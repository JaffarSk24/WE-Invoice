// One scan can hold several receipts: each QR code of eKasa becomes a document of its own with the same file,
// and the same file alone never makes two receipts one.
import { describe, it, expect, beforeEach } from 'vitest';
import { createStore, memoryAdapter } from '../../store/index.js';
import { intakeFile } from './intake.js';
import { retryLookups } from './ekasa-queue.js';

const today = '2026-03-10';
const ID = (n) => `O-${String(n).repeat(32)}`;
// eKasa does not answer: the receipts wait for it, each with its own id.
const transport = { gatewayUrl: p => p, http: async () => ({ ok: false, status: 404, json: async () => ({}) }) };
const file = { name: 'three.pdf', type: 'application/pdf', size: 5, arrayBuffer: async () => new TextEncoder().encode('three').buffer };
const reader = (qr) => async () => ({ kind: 'PDF', found: { xml: [], qr, text: '', ocrText: '' }, pages: [] });
let store;

const open = async () => {
  const s = createStore({ adapter: memoryAdapter(), emitter: () => {} });
  await s.open();
  await s.createCompany({ name: 'Invented s.r.o.' });
  return s;
};
beforeEach(async () => { store = await open(); });

const ids = (docs) => docs.map(d => d.inbox.receiptId).sort();

describe('several receipts in one file', () => {
  it('makes a document of each receipt, all with the file, and none twice', async () => {
    const out = await intakeFile(file, { store, today, transport, readFile: reader([ID(1), ID(2), ID(2), ID(3)]) });
    expect(out.more).toHaveLength(2);
    const docs = store.list('documents');
    expect(ids(docs)).toEqual([ID(1), ID(2), ID(3)]);
    expect(new Set(docs.map(d => d.attachments[0].sha256)).size).toBe(1);
    await intakeFile(file, { store, today, transport, readFile: reader([ID(1), ID(2), ID(3)]) });
    expect(store.list('documents')).toHaveLength(3);
  });

  it('keeps one receipt one document', async () => {
    const out = await intakeFile(file, { store, today, transport, readFile: reader([ID(1), ID(1)]) });
    expect(out.more).toBeUndefined();
    expect(store.list('documents')).toHaveLength(1);
  });

  // eKasa answers, or the gateway has no more requests this minute (RATE_LIMITED), or eKasa does not know the receipt yet (739).
  const answer = (n) => ({
    receiptId: ID(n), okp: `${n}`.repeat(8), issuedAt: '2026-03-09T10:15:00+01:00', seller: { name: 'Vymyslené stavebniny s.r.o.', ico: '12345679', dic: '2020000001', icDph: null, address: '' },
    items: [{ name: 'SKRUTKY 4X40', qty: '1', price: `${n}.50`, vatRate: '23' }], totals: { total: `${n}.50` }
  });
  const gateway = (known) => ({ gatewayUrl: p => p, http: async ({ body }) => {
    const n = [1, 2, 3, 4].find(i => ID(i) === JSON.parse(body).receiptId);
    if (known.has(n)) return { ok: true, status: 200, json: async () => answer(n) };
    return n === 4 ? { ok: false, status: 404, json: async () => ({}) } : { ok: false, status: 429, json: async () => ({ error: { code: 'RATE_LIMITED' } }) };
  } });
  const grosses = () => Object.fromEntries(store.list('documents').map(d => [d.inbox.receiptId[2], d.totals.gross]));

  it('completes the receipts eKasa did not answer later, each its own document and none twice', async () => {
    const readFile = reader([ID(1), ID(2), ID(3), ID(4)]);
    const known = new Set([1]);
    const out = await intakeFile(file, { store, today, transport: gateway(known), readFile });
    expect(out.more.flatMap(m => m.warnings).sort()).toEqual(['EKASA_RECEIPT_NOT_FOUND', 'RATE_LIMITED', 'RATE_LIMITED']);
    expect(store.list('documents').filter(d => d.inbox.ekasaLookup.state === 'PENDING')).toHaveLength(3);
    await intakeFile(file, { store, today, transport: gateway(known), readFile });
    expect(store.list('documents')).toHaveLength(4);
    [2, 3, 4].forEach(n => known.add(n));
    const later = new Date(Date.now() + 2 * 3600 * 1000);
    await retryLookups({ store, paper: async () => null, transport: gateway(known), now: () => later, wait: async () => {} });
    expect(grosses()).toEqual({ 1: '1.50', 2: '2.50', 3: '3.50', 4: '4.50' });
    expect(new Set(store.list('documents').map(d => d.attachments[0].id)).size).toBe(4);
  });

  it('brings back only the receipt that was deleted when the file is read again', async () => {
    const deps = { store, today, transport, readFile: reader([ID(1), ID(2), ID(3)]) };
    await intakeFile(file, deps);
    await store.remove('documents', store.list('documents').find(d => d.inbox.receiptId === ID(2)).id);
    const again = await intakeFile(file, deps);
    expect(again.doc.inbox.receiptId).toBe(ID(2));
    expect(again.more).toEqual([]);
    expect(ids(store.list('documents'))).toEqual([ID(1), ID(2), ID(3)]);
  });

  it('never reads the marked places of the page for one receipt of several', async () => {
    await store.insert('contacts', { name: 'Vymyslené stavebniny s.r.o.', ico: '12345679', purchaseTemplate: { regions: { vs: { page: 1, x: 0, y: 0, w: 1, h: 1 } } } });
    const pages = [[{ str: '2026999', x: 0.4, y: 0.4, w: 0.1, h: 0.02 }]];
    await intakeFile(file, { store, today, transport: gateway(new Set([1, 2])), readFile: async () => ({ kind: 'PDF', found: { xml: [], qr: [ID(1), ID(2)], text: '', ocrText: '' }, pages }) });
    expect(store.list('documents').map(d => d.vs)).toEqual([null, null]);
    expect(grosses()).toEqual({ 1: '1.50', 2: '2.50' });
  });

  it('keeps the invoice the receipts are stapled to as a document of its own, once', async () => {
    const invoice = 'SPD*1.0*ACC:SK3112000000198742637541*AM:250.00*CC:EUR*X-VS:2026101*RN:VYMYSLENY DODAVATEL';
    const deps = { store, today, transport, readFile: reader([invoice, ID(1), ID(2)]) };
    await intakeFile(file, deps);
    await intakeFile(file, deps);
    const docs = store.list('documents');
    expect(docs).toHaveLength(3);
    const other = docs.find(d => !d.inbox.receiptId);
    expect(other).toMatchObject({ kind: 'RECEIVED_INVOICE', vs: '2026101', totals: { gross: '250.00' } });
  });
});
