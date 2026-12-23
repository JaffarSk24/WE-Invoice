// A register receipt of an invoice already in the books is offered as its payment in the Inbox, not saved as a second document.
import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { createStore, memoryAdapter } from '../../store/index.js';
import { intakeFile } from './intake.js';
import { inboxQueue } from './data.js';
import { getFile } from './file-store.js';

const dir = new URL('../../../../tests/fixtures/inbox/', import.meta.url);
const read = (p) => readFileSync(new URL(p, dir), 'utf8');
const { company } = JSON.parse(read('cases.json'));
const today = '2026-10-18';
const fileOf = (name, text) => ({ name, type: 'application/pdf', size: text.length, arrayBuffer: async () => new TextEncoder().encode(text).buffer });
const textReader = (text) => async () => ({ kind: 'PDF', found: { xml: [], qr: [], text, ocrText: '' }, pages: [[]], canvases: [] });
const RECEIPT = 'Pokladničný doklad\nÚhrada faktúry\nČíslo faktúry: 2026105\n12.10.2026\nSpolu: 221,40 EUR\nOKP: 0A1B2C3D-4E5F6071-8293A4B5-C6D7E8F9-01234567\nID dokladu: O-0123456789ABCDEF0123456789ABCDEF';

let store;
let invoice;
beforeEach(async () => {
  store = createStore({ adapter: memoryAdapter(), emitter: () => {} });
  await store.open();
  await store.createCompany({ ...company });
  invoice = (await intakeFile(fileOf('fa.pdf', 'x'), { store, today, readFile: textReader(read('text/sk-invoice-simple.txt')) })).doc;
});

describe('Inbox receipt of an invoice', () => {
  it('records the receipt as a cash payment of the invoice when the user agrees, and makes no second document', async () => {
    const asked = [];
    const out = await intakeFile(fileOf('blocek.pdf', 'x'), { store, today, readFile: textReader(RECEIPT), offerReceiptPayment: async (found, doc) => { asked.push([found.documentId, doc.number]); return true; } });
    expect(asked).toEqual([[invoice.id, '2026105']]);
    expect(out.doc).toBeNull();
    const saved = store.get('documents', invoice.id);
    expect(saved.payments).toHaveLength(1);
    expect(saved.payments[0]).toMatchObject({ amount: '221.40', method: 'CASH', date: '2026-10-12', ekasaOkp: '0A1B2C3D-4E5F6071-8293A4B5-C6D7E8F9-01234567' });
    expect(saved.attachments.map(a => a.name)).toEqual(['fa.pdf', 'blocek.pdf']);
    expect((await getFile(saved.attachments[1].id)).name).toBe('blocek.pdf');
    // The invoice still waits in the Inbox for its review, and the cash payment is in the cash book.
    expect(saved.status).toBe('TO_PROCESS');
    expect(inboxQueue(store).map(d => d.id)).toEqual([invoice.id]);
    expect(saved.payments[0].cashBookId).toBeTruthy();
    expect(store.list('documents').filter(d => d.paysDocId === invoice.id)).toHaveLength(1);
  });

  it('saves the file as a document of its own when the user declines, and without an offer', async () => {
    const declined = await intakeFile(fileOf('blocek.pdf', 'x'), { store, today, readFile: textReader(RECEIPT), offerReceiptPayment: async () => false });
    expect(declined.doc).toMatchObject({ number: '2026105' });
    expect(store.get('documents', invoice.id).payments || []).toHaveLength(0);
    // The same receipt once more is known by its receipt id and not stored twice.
    const again = await intakeFile(fileOf('blocek2.pdf', 'x'), { store, today, readFile: textReader(RECEIPT) });
    expect(again).toMatchObject({ doc: null, duplicateOf: declined.doc.id });
  });

  it('does not ask for a file that is no receipt', async () => {
    let asked = 0;
    const out = await intakeFile(fileOf('fa2.pdf', 'x'), { store, today, readFile: textReader(read('text/sk-invoice-simple.txt')), offerReceiptPayment: async () => { asked += 1; return true; } });
    expect(asked).toBe(0);
    expect(out.doc).not.toBeNull();
  });
});
