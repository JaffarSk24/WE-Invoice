// The PDF of eKasa takes the place of the camera frame: at once when eKasa
// answers, later when the queue gets the answer, never on a file the user
// gave. Invented receipts and companies only.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { createStore, memoryAdapter } from '../../store/index.js';
import { setPdfEngine } from '../../pdf/engine.js';
import { intakeFile, recentRead } from './intake.js';
import { retryLookups } from './ekasa-queue.js';
import { getFile } from './file-store.js';
import { saveDocument, deleteDocument } from './review-actions.js';
import { valuesOf } from './review-values.js';
import { receiptPaper } from './receipt-paper.js';

const { company } = JSON.parse(readFileSync(new URL('../../../../tests/fixtures/inbox/cases.json', import.meta.url), 'utf8'));
const ID = 'O-0123456789ABCDEF0123456789ABCDEF';
const T0 = new Date('2026-10-18T10:00:00Z');
const ANSWER = {
  receiptId: ID, okp: null, issuedAt: '2026-10-17T09:30:00Z', seller: { name: 'Obchod Skúška s.r.o.', ico: '35000001', address: 'Hlavná 1, Trnava' },
  items: [{ name: 'Papier', qty: '1', price: '3.60', vatRate: '23' }], totals: { total: '3.60' }
};
const transport = (answer) => ({ gatewayUrl: p => p, http: async () => { if (!answer) throw new Error('network down'); return { status: 200, ok: true, json: async () => answer }; } });
const frame = { name: 'blok-1.jpg', type: 'image/jpeg', size: 5, arrayBuffer: async () => new TextEncoder().encode('frame').buffer };
const reader = async () => ({ kind: 'IMAGE', found: { xml: [], qr: [], text: '', ocrText: '' }, pages: [[]], canvases: [{ width: 1 }] });
const text = (file) => new TextDecoder().decode(file.bytes);

let store;
let rendered;
beforeEach(async () => {
  rendered = 0;
  setPdfEngine({ render: async (def) => { rendered += 1; return new Blob([`%PDF ${def.info.title}`], { type: 'application/pdf' }); } });
  store = createStore({ adapter: memoryAdapter(), emitter: () => {} });
  await store.open();
  await store.createCompany({ ...company });
});

afterEach(() => vi.restoreAllMocks());

const scan = (answer, deps = {}) => intakeFile(frame, { store, today: '2026-10-18', readFile: reader, knownQr: ID, now: () => T0, transport: transport(answer), ...deps });
const ask = (deps = {}) => retryLookups({ store, transport: transport(ANSWER), now: () => new Date(T0.getTime() + 120000), wait: async () => {}, ...deps });

describe('the file of a receipt read by the camera', () => {
  it('is the PDF of the answer, not the frame', async () => {
    const { doc } = await scan(ANSWER);
    expect(doc.attachments).toEqual([{ id: expect.any(String), name: 'Blocek_17.10.2026_Obchod_Skuska_s.r.o_ABCDEF.pdf', mime: 'application/pdf', size: expect.any(Number), sha256: expect.stringMatching(/^[0-9a-f]{64}$/) }]);
    const file = await getFile(doc.attachments[0].id);
    expect(text(file)).toBe(`%PDF Pokladničný doklad ${ID}`);
    expect(file).toMatchObject({ type: 'application/pdf', pages: [] });
    expect(doc.attachments[0].size).toBe(file.bytes.length);
    expect(doc.inbox.cameraFrame).toBeUndefined();
    expect(recentRead(doc.id).canvases).toEqual([]);
  });

  it('stays the picture the user gave or took by the button', async () => {
    const { doc } = await scan(ANSWER, { knownQr: null, readFile: async () => ({ ...(await reader()), found: { xml: [], qr: [ID], text: '', ocrText: '' } }) });
    expect(doc.attachments[0].name).toBe('blok-1.jpg');
    expect(doc.inbox.cameraFrame).toBeUndefined();
    expect(rendered).toBe(0);
  });

  it('stays the frame when the PDF cannot be made', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    setPdfEngine({ render: async () => { throw new Error('no fonts'); } });
    expect(await receiptPaper(ANSWER)).toBeNull();
    const { doc } = await scan(ANSWER);
    expect(doc.attachments[0].name).toBe('blok-1.jpg');
    expect(doc.totals.gross).toBe('3.60');
  });

  it('is kept with the invoice when the receipt is one of the company itself', async () => {
    const own = { ...ANSWER, seller: { name: company.name, ico: company.ico, dic: company.dic } };
    const { receipt } = await scan(own, { offerReceiptPayment: async () => false });
    expect(receipt).toMatchObject({ linked: null, data: { file: { type: 'application/pdf' } } });
  });
});

describe('a receipt eKasa answers later', () => {
  it('has the frame until then, and the PDF after', async () => {
    const { doc } = await scan(null);
    const frameId = doc.attachments[0].id;
    expect(doc.inbox.cameraFrame).toBe(frameId);
    await ask();
    const saved = store.get('documents', doc.id);
    expect(saved.attachments).toHaveLength(1);
    expect(saved.attachments[0]).toMatchObject({ mime: 'application/pdf', sha256: expect.stringMatching(/^[0-9a-f]{64}$/) });
    expect(text(await getFile(saved.attachments[0].id))).toContain(ID);
    expect(await getFile(frameId)).toBeNull();
    expect(saved.inbox.cameraFrame).toBeUndefined();
    // The pages read in this session belong to the frame.
    expect(recentRead(doc.id).fileId).toBe(frameId);
  });

  it('gets it on an edited draft too, whose values stay', async () => {
    const { doc } = await scan(null);
    await store.update('documents', doc.id, { number: 'typed-by-hand' });
    await ask();
    const saved = store.get('documents', doc.id);
    expect(saved.number).toBe('typed-by-hand');
    expect(saved.inbox.ekasaFound.receiptId).toBe(ID);
    expect(saved.attachments[0].mime).toBe('application/pdf');
  });

  it('leaves a draft confirmed while the PDF was made as it is, and no file behind', async () => {
    const { doc } = await scan(null);
    const made = vi.fn(async () => {
      await store.update('documents', doc.id, { status: 'BOOKED' });
      return { name: 'x.pdf', type: 'application/pdf', size: 1, bytes: new Uint8Array([1]) };
    });
    await ask({ paper: made });
    expect(made).toHaveBeenCalledTimes(1);
    const saved = store.get('documents', doc.id);
    expect(saved.attachments).toEqual(doc.attachments);
    expect(text(await getFile(doc.attachments[0].id))).toBe('frame');
  });

  it('is never lost from a receipt confirmed while the answer came', async () => {
    const { doc } = await scan(null);
    // The confirmation has read the draft with its frame; the queue swaps the file before the confirmation writes.
    const insert = store.insert.bind(store);
    vi.spyOn(store, 'insert').mockImplementation(async (collection, record) => {
      if (collection === 'contacts') await ask();
      return insert(collection, record);
    });
    const values = { ...valuesOf(doc), supplierName: 'Obchod Skúška s.r.o.', ico: '35000001', number: '1', issueDate: '2026-10-17', net: '3.60', vat: '0.00', total: '3.60' };
    const saved = await saveDocument(store, doc, values, { today: '2026-10-18' });
    expect(store.insert).toHaveBeenCalledWith('contacts', expect.anything());
    expect(saved.status).not.toBe('TO_PROCESS');
    expect(saved.attachments[0].mime).toBe('application/pdf');
    expect(await getFile(saved.attachments[0].id)).not.toBeNull();
  });

  it('goes with a draft deleted from a screen opened before the swap', async () => {
    const { doc } = await scan(null);
    await ask();
    const pdf = store.get('documents', doc.id).attachments[0].id;
    await deleteDocument(store, doc);
    expect(await getFile(pdf)).toBeNull();
  });

  it('does not stop the queue when the device has no room for the PDF', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { doc } = await scan(null);
    const digest = vi.spyOn(globalThis.crypto.subtle, 'digest').mockRejectedValue(new Error('refused'));
    expect(await ask()).toMatchObject([{ id: doc.id, state: 'DONE', applied: true }]);
    digest.mockRestore();
    const saved = store.get('documents', doc.id);
    expect(saved.attachments).toEqual(doc.attachments);
    expect(text(await getFile(saved.attachments[0].id))).toBe('frame');
  });

  it('keeps the frame and the answer when the PDF cannot be made', async () => {
    const { doc } = await scan(null);
    await ask({ paper: async () => null });
    const saved = store.get('documents', doc.id);
    expect(saved.attachments).toEqual(doc.attachments);
    expect(saved.totals.gross).toBe('3.60');
  });
});
