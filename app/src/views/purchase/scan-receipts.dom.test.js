// @vitest-environment happy-dom
// What the scanner's list and its next try get from the Inbox: a line for each receipt of a picture, and a new try for one that was not stored. Invented data only.
import { describe, it, expect, beforeEach, beforeAll, vi } from 'vitest';
import { setLanguage } from '../../i18n/index.js';
import { createStore, memoryAdapter } from '../../store/index.js';
import { setPref } from '../../prefs.js';

const ID = (n) => `O-${String(n).repeat(32)}`;
let codes = [];
let broken = false;
vi.mock('../../ocr/read-file.js', () => ({ readInboxFile: async () => {
  if (broken) throw new Error('unreadable');
  return { kind: 'IMAGE', found: { xml: [], qr: codes, text: '', ocrText: '' }, pages: [] };
} }));
let options = null;
const lines = [];
const released = [];
const counts = [];
vi.mock('./receipt-scanner.js', () => ({ openReceiptScanner: (o) => {
  options = o;
  return { setCounts: c => counts.push({ ...c }), release: c => released.push(c), addEntry: () => { const line = {}; lines.push(line); return { set: (state, doc) => Object.assign(line, { state, id: doc?.inbox?.receiptId || null }) }; } };
} }));
const { scanReceipts } = await import('./inbox-view.js');

const transport = { gatewayUrl: p => p, http: async ({ body }) => {
  const id = JSON.parse(body).receiptId;
  return { ok: true, status: 200, json: async () => ({ receiptId: id, okp: null, issuedAt: '2026-03-09T10:15:00+01:00', seller: { name: 'Vymyslené stavebniny s.r.o.', ico: '12345679', dic: '2020000001', icDph: null, address: '' },
    items: [{ name: 'SKRUTKY 4X40', qty: '1', price: '2.50', vatRate: '23' }], totals: { total: '2.50' } }) };
} };
const picture = { name: 'blok.jpg', type: 'image/jpeg', size: 3, arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer };

beforeAll(async () => { await setLanguage('sk'); });
beforeEach(async () => {
  setPref('demo', false);
  const store = createStore({ adapter: memoryAdapter(), emitter: () => {} });
  await store.open();
  await store.createCompany({ name: 'Skúšobná s.r.o.' });
  document.body.innerHTML = '';
  broken = false;
  [lines, released, counts].forEach((list) => { list.length = 0; });
  await scanReceipts({ transport, progressList: document.createElement('ul') });
});

describe('scanning receipts into the Inbox', () => {
  it('gives each receipt of one picture its line and counts them all', async () => {
    codes = [ID(1), ID(2)];
    options.onCapture(picture, { qrText: null });
    await vi.waitFor(() => expect(counts.at(-1)).toEqual({ read: 2, waiting: 0, failed: 0 }));
    expect(lines).toEqual([{ state: 'read', id: ID(1) }, { state: 'read', id: ID(2) }]);
    expect(released).toEqual([]);
  });

  it('lets a receipt that could not be read be taken again', async () => {
    broken = true;
    vi.spyOn(console, 'error').mockImplementation(() => {});
    options.onCapture(picture, { qrText: ID(3) });
    await vi.waitFor(() => expect(counts.at(-1)).toEqual({ read: 0, waiting: 0, failed: 1 }));
    expect(lines.map(l => l.state)).toEqual(['failed']);
    expect(released).toEqual([ID(3)]);
  });
});
