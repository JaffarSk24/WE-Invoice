// @vitest-environment happy-dom
// The items of a receipt: the doubtful ones off from intake on, the checkboxes of the review changing
// the amounts of the form, and an item the user counted known the next time. Invented company, shop and receipts.
import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { matchStatement } from '@we-invoice/core';
import { setLanguage, t } from '../../i18n/index.js';
import { createStore, memoryAdapter } from '../../store/index.js';
import { setPref } from '../../prefs.js';
import { intakeFile } from './intake.js';
import { retryLookups } from './ekasa-queue.js';
import { saveDocument } from './review-actions.js';
import { valuesOf } from './review-values.js';
import { renderReview } from './review-view.js';
import { receiptItemsPanel, readyItems } from './receipt-items.js';
import { amountText } from './amount-text.js';

const today = '2026-11-20';
const COMPANY = {
  name: 'Skúšobná s.r.o.', legalForm: 'SRO', taxpayerType: 'PO', vatMode: 'PAYER', vatPeriod: 'MONTH', accountingMode: 'DOUBLE', carUse: { kind: 'NOT_PASSENGER' },
  ico: '87654321', icDph: 'SK2020000004', bankAccounts: [{ id: 'ba1', name: 'Bežný', iban: 'SK3100000000000000000001', currency: 'EUR' }]
};
const item = (name, price, vatRate = '19', qty = '1') => ({ name, qty, price, vatRate });
const FUEL = item('Nafta motorová', '66.08', '23', '40.5');
const MIXED = [FUEL, item('Bageta so šunkou', '2.29'), item('Čaj čierny', '2.29'), item('Cukríky', '1.59'), item('Záloha fľaša PET', '0.15', '0')];
const PAPER = [item('Papier A4', '4.80', '23'), item('Toner', '10.50', '23')];
const ODD = 'Výbava QZ-7';
const flush = () => new Promise(r => setTimeout(r, 0));

let store;
let root;
let count = 0;

beforeAll(async () => { await setLanguage('sk'); });
beforeEach(async () => {
  setPref('demo', false);
  store = createStore({ adapter: memoryAdapter(), emitter: () => {} });
  await store.open();
  await store.createCompany({ ...COMPANY });
  document.body.innerHTML = '';
  root = document.createElement('main');
  document.body.append(root);
  window.location.hash = '#/inbox';
});

const sumOf = (items) => (items.reduce((s, i) => s + Math.round(Number(i.price) * 100), 0) / 100).toFixed(2);
function answerOf(items) {
  count += 1;
  return {
    receiptId: `O-${String(count).padStart(32, '0')}`, okp: null, issuedAt: '2026-11-10T10:15:00+01:00',
    seller: { name: 'Vymyslený obchod s.r.o.', ico: '12345679', icDph: 'SK2023000001' }, items, totals: { total: sumOf(items) }
  };
}
const transportOf = (answer) => ({ gatewayUrl: (p) => p, async http() { if (!answer) throw new Error('network down'); return { status: 200, ok: true, json: async () => answer }; } });
const reader = async () => ({ kind: 'IMAGE', found: { xml: [], qr: [], text: '', ocrText: '' }, pages: [[]], canvases: [] });
const file = () => ({ name: `blok-${count}.jpg`, type: 'image/jpeg', size: 1, arrayBuffer: async () => new TextEncoder().encode(`x${count}`).buffer });
async function scan(items) {
  const answer = answerOf(items);
  return intakeFile(file(), { store, today, readFile: reader, paper: async () => null, knownQr: answer.receiptId, transport: transportOf(answer) });
}
const get = (doc) => store.get('documents', doc.id);
const names = (doc) => doc.lines.map(l => l.name);
const onOf = (doc) => doc.inbox.items.rows.map(r => r.on);
// A receipt stored before its items were told apart: the whole of it on the draft.
async function older() {
  const { doc } = await scan(MIXED);
  const whole = [...doc.lines, ...doc.inbox.items.left];
  const { items, ...inbox } = doc.inbox;
  const { full } = items;
  return store.update('documents', doc.id, {
    lines: whole, inbox, totals: { ...doc.totals, net: full.net, vat: full.vat, gross: full.gross, payable: full.gross, breakdown: full.breakdown }
  });
}

const field = (name) => root.querySelector(`input[data-field="${name}"], select[data-field="${name}"], textarea[data-field="${name}"]`);
const checkOf = (doc, name) => root.querySelector(`[data-item-check="${get(doc).inbox.items.rows.find(r => r.name === name).id}"]`);
const toggle = async (box) => { box.checked = !box.checked; box.dispatchEvent(new Event('change', { bubbles: true })); await flush(); };
const click = async (selector) => { root.querySelector(selector).click(); await flush(); await flush(); await flush(); };
const sumText = (name) => root.querySelector(`[data-sum="${name}"]`).textContent;
const open = (doc, route = 'inbox') => { root.innerHTML = ''; renderReview(root, { id: doc.id, route, ctx: {} }); };

describe('a mixed receipt', () => {
  it('comes in with the doubtful items off and only the sure part counted', async () => {
    const { doc } = await scan(MIXED);
    expect(names(doc)).toEqual(['Nafta motorová']);
    expect(doc.totals).toMatchObject({ net: '53.72', vat: '12.36', gross: '66.08' });
    expect(doc.inbox.items.paid).toBe('72.40');
    expect(onOf(doc)).toEqual([true, false, false, false, false]);
    expect(doc.inbox.items.rows.slice(1).map(r => r.reason)).toEqual(['FOOD', 'DRINK', 'FOOD', 'DEPOSIT']);
  });

  it('gets the same when eKasa answers later', async () => {
    const answer = answerOf(MIXED);
    const { doc } = await intakeFile(file(), { store, today, readFile: reader, paper: async () => null, knownQr: answer.receiptId, transport: transportOf(null) });
    expect(doc.inbox.items).toBeUndefined();
    await retryLookups({ store, paper: async () => null, transport: transportOf(answer), now: () => new Date(Date.now() + 3600000), wait: async () => {} });
    expect(names(get(doc))).toEqual(['Nafta motorová']);
    expect(get(doc).inbox.items.paid).toBe('72.40');
  });

  it('leaves an invoice and a processed receipt alone', async () => {
    const { doc } = await scan(PAPER);
    expect(doc.inbox.items.rows.every(r => r.on)).toBe(true);
    const invoice = { ...doc, kind: 'RECEIVED_INVOICE', inbox: {} };
    expect(readyItems(store, invoice)).toBe(invoice);
    const processed = { ...doc, status: 'PROCESSED', inbox: {} };
    expect(readyItems(store, processed)).toBe(processed);
  });
});

describe('the items in the review', () => {
  it('change the amounts of the form and keep what else was typed', async () => {
    const { doc } = await scan(MIXED);
    open(doc);
    expect(root.querySelectorAll('[data-item-check]')).toHaveLength(5);
    expect(root.querySelector('[data-item-reason="DEPOSIT"]').textContent).toBe(t('receipts.reason.DEPOSIT'));
    expect(field('total').value).toBe(amountText('66.08'));
    field('note').value = 'vlastná poznámka';
    await toggle(checkOf(doc, 'Bageta so šunkou'));
    expect(field('total').value).toBe(amountText('68.37'));
    expect(field('note').value).toBe('vlastná poznámka');
    expect(get(doc).totals.gross).toBe('68.37');
    expect(sumText('counted')).toContain('68,37');
    expect(sumText('leftOut')).toContain('4,03');
    expect(sumText('paid')).toContain('72,40');
    await toggle(checkOf(doc, 'Bageta so šunkou'));
    expect(field('total').value).toBe(amountText('66.08'));
    await click('[data-action="items-all"]');
    expect(field('total').value).toBe(amountText('72.40'));
    expect([...root.querySelectorAll('[data-item-check]')].every(b => b.checked)).toBe(true);
    await click('[data-action="items-sure"]');
    expect(field('total').value).toBe(amountText('66.08'));
    expect(field('note').value).toBe('vlastná poznámka');
  });

  it('say what the part left out means for the money, only while something is left out', async () => {
    const { doc } = await scan(MIXED);
    open(doc);
    const note = root.querySelector('[data-note="money"]');
    expect(note.hidden).toBe(false);
    expect(note.textContent).toBe(t('receipts.items.money'));
    await click('[data-action="items-all"]');
    expect(note.hidden).toBe(true);
  });

  it('are applied to an older waiting receipt when it is opened', async () => {
    const doc = await older();
    open(doc);
    expect(field('total').value).toBe(amountText('66.08'));
    expect(get(doc).inbox.items.paid).toBe('72.40');
  });

  it('are shown the same on a computer that may not write', async () => {
    const doc = await older();
    root.replaceChildren(receiptItemsPanel(store, readyItems(store, doc), { writable: false }));
    expect([...root.querySelectorAll('[data-item-check]')].map(b => b.checked)).toEqual([true, false, false, false, false]);
    expect([sumText('counted'), sumText('leftOut')]).toEqual([expect.stringContaining('66,08'), expect.stringContaining('6,32')]);
  });

  it('are confirmed by the plain Confirm button, and shown read only afterwards', async () => {
    const { doc } = await scan(MIXED);
    open(doc);
    field('paymentMethod').value = 'CARD';
    await click('[data-action="save"]');
    const saved = get(doc);
    expect(saved.status).not.toBe('TO_PROCESS');
    expect(names(saved)).toEqual(['Nafta motorová']);
    expect(saved.totals.gross).toBe('66.08');
    expect(saved.inbox.items.confirmedAt).toBeTruthy();
    open(saved, 'expenses');
    const left = root.querySelector('[data-panel="receipt-left-out"]');
    expect(left.querySelectorAll('li')).toHaveLength(4);
    expect(left.querySelector('[data-sum="left"]').textContent).toContain('6,32');
    expect(left.querySelector('input')).toBeNull();
  });

  it('keep a ticked item when the plain Confirm button follows', async () => {
    const { doc } = await scan(MIXED);
    open(doc);
    await toggle(checkOf(doc, 'Bageta so šunkou'));
    field('paymentMethod').value = 'CARD';
    await click('[data-action="save"]');
    expect(get(doc).status).not.toBe('TO_PROCESS');
    expect(get(doc).totals.gross).toBe('68.37');
    expect(names(get(doc))).toEqual(['Nafta motorová', 'Bageta so šunkou']);
    expect(get(doc).inbox.items.paid).toBe('72.40');
  });

  it('count only the sure part when form values of the whole receipt are confirmed', async () => {
    const doc = await older();
    const saved = await saveDocument(store, doc, { ...valuesOf(doc, { company: store.company() }), paymentMethod: 'CARD' }, { today });
    expect(saved.totals.gross).toBe('66.08');
    expect(saved.inbox.items.confirmedAt).toBeTruthy();
  });

  it('pay only the counted part out of the cash book when paid in cash', async () => {
    const { doc } = await scan(MIXED);
    open(doc);
    field('paymentMethod').value = 'CASH';
    await click('[data-action="save"]');
    await flush();
    expect(get(doc).payments.map(p => p.amount)).toEqual(['66.08']);
    expect(store.list('documents').filter(d => d.kind === 'CASH_OUT').map(v => v.totals.payable)).toEqual(['66.08']);
  });

  it('are tied to the card line of the whole sum, which pays the counted part', async () => {
    const { doc } = await scan(MIXED);
    const saved = await saveDocument(store, doc, { ...valuesOf(doc, { company: store.company() }), paymentMethod: 'CARD' }, { today });
    const line = (amount) => ({ id: 't1', date: '2026-11-11', amount, currency: 'EUR', bankOp: 'CARD_PAYMENT', counterpartyName: 'Vymyslený obchod' });
    const [whole] = matchStatement([line('-72.40')], [saved]);
    expect(whole.proposals[0].allocations).toEqual([{ docId: saved.id, amount: '66.08' }]);
    // A card line of the counted amount alone is more likely another purchase: never ticked by itself.
    const [counted] = matchStatement([line('-66.08')], [saved]);
    expect(counted.preselected).toBeNull();
  });

  it('give way to amounts typed by hand', async () => {
    const { doc } = await scan(MIXED);
    const typed = { ...valuesOf(doc, { company: store.company() }), paymentMethod: 'CARD', net: '57.00', vat: '13.00', total: '70.00' };
    const saved = await saveDocument(store, doc, typed, { today });
    expect(saved.totals.gross).toBe('70.00');
    expect(saved.inbox.items).toBeUndefined();
  });

  it('are refused when all are off', async () => {
    const { doc } = await scan(MIXED);
    open(doc);
    await toggle(checkOf(doc, 'Nafta motorová'));
    expect(get(doc).totals.gross).toBe('0.00');
    field('paymentMethod').value = 'CARD';
    await click('[data-action="save"]');
    expect(document.body.textContent).toContain(t('errors.RECEIPT_ITEMS_ALL_OFF'));
    expect(get(doc).status).toBe('TO_PROCESS');
    await expect(saveDocument(store, get(doc), { ...valuesOf(get(doc), { company: store.company() }), total: '0.00' }, { today })).rejects.toMatchObject({ code: 'RECEIPT_ITEMS_ALL_OFF' });
  });
});

describe('what the program learns', () => {
  it('counts an item the user counted before, never a drink', async () => {
    const list = [item(ODD, '12.00', '23'), item('Nápoj bylinkový', '2.29')];
    const { doc } = await scan(list);
    expect(onOf(doc)).toEqual([false, false]);
    expect(doc.inbox.items.rows[0].reason).toBe('UNKNOWN');
    open(doc);
    await click('[data-action="items-all"]');
    field('paymentMethod').value = 'CARD';
    await click('[data-action="save"]');
    expect(get(doc).status).not.toBe('TO_PROCESS');
    const second = await scan(list);
    expect(onOf(second.doc)).toEqual([true, false]);
  });
});
