// @vitest-environment happy-dom
// A dropped file with several receipts: every one waits in the Inbox, and the message says when any of them still waits
// for eKasa. Invented data only.
import { describe, it, expect, beforeEach, beforeAll, vi } from 'vitest';
import { setLanguage, t } from '../../i18n/index.js';
import { createStore, memoryAdapter } from '../../store/index.js';
import { setPref } from '../../prefs.js';

const ID = (n) => `O-${String(n).repeat(32)}`;
vi.mock('../../ocr/read-file.js', () => ({ readInboxFile: async () => ({ kind: 'PDF', found: { xml: [], qr: [1, 2, 3].map(n => `O-${String(n).repeat(32)}`), text: '', ocrText: '' }, pages: [] }) }));
const { handleFiles } = await import('./inbox-view.js');
const { inboxColumns } = await import('./columns.js');

const answer = (id) => ({
  receiptId: id, okp: id.slice(2, 10), issuedAt: '2026-03-09T10:15:00+01:00', seller: { name: 'Vymyslené stavebniny s.r.o.', ico: '12345679', dic: '2020000001', icDph: null, address: '' },
  items: [{ name: 'SKRUTKY 4X40', qty: '1', price: '2.50', vatRate: '23' }], totals: { total: '2.50' }
});
// eKasa answers the first receipt only.
const transport = { gatewayUrl: p => p, http: async ({ body }) => {
  const { receiptId } = JSON.parse(body);
  return receiptId === ID(1) ? { ok: true, status: 200, json: async () => answer(receiptId) } : { ok: false, status: 429, json: async () => ({ error: { code: 'RATE_LIMITED' } }) };
} };
const file = { name: 'page.pdf', type: 'application/pdf', size: 3, arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer };

let store;
beforeAll(async () => { await setLanguage('sk'); });
beforeEach(async () => {
  setPref('demo', false);
  store = createStore({ adapter: memoryAdapter(), emitter: () => {} });
  await store.open();
  await store.createCompany({ name: 'Skúšobná s.r.o.' });
  document.body.innerHTML = '';
});

describe('several receipts of a dropped file', () => {
  it('wait in the Inbox each, and the message says some wait for eKasa', async () => {
    const created = await handleFiles([file], { transport, progressList: document.createElement('ul') });
    expect(created).toHaveLength(1);
    expect(store.list('documents').map(d => d.inbox.receiptId).sort()).toEqual([ID(1), ID(2), ID(3)]);
    expect(store.list('documents').every(d => d.status === 'TO_PROCESS')).toBe(true);
    const chip = inboxColumns().find(c => c.id === 'confidence');
    const waits = store.list('documents').map(doc => chip.render({ doc, confidence: 0.2 }).dataset?.marker || null);
    expect(waits.filter(m => m === 'ekasaPending')).toHaveLength(2);
    expect(document.body.textContent).toContain(t('receipts.inbox.several', { count: 3 }));
    expect(document.body.textContent).toContain(t('receipts.inbox.ekasaLater'));
  });
});
