// @vitest-environment happy-dom
// The car of a purchase that is no scanned receipt, and of amounts typed by
// hand: an invoice with fuel asks too, the expense category tells the car of a
// document read without its items, fuel and other goods stay apart when a total
// is typed over, and the figures of the screen are those of the cash journal.
// Invented company, suppliers and amounts.
import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { vatRecords, draftFromRecognition, emptyRecognition, recognizeEkasaReceipt, withCarUse } from '@we-invoice/core';
import { setLanguage, t } from '../../i18n/index.js';
import { createStore, memoryAdapter } from '../../store/index.js';
import { setPref } from '../../prefs.js';
import { saveDocument } from './review-actions.js';
import { valuesOf } from './review-values.js';
import { carFigures } from './receipt-car.js';
import { renderReview } from './review-view.js';
import { formatAmount } from '../../components/decimal.js';

const today = '2026-11-20';
const COMPANY = { name: 'Skúšobná s.r.o.', legalForm: 'SRO', taxpayerType: 'PO', vatMode: 'PAYER', vatPeriod: 'MONTH', accountingMode: 'EXTERNAL', ico: '87654321', icDph: 'SK2020000004', bankAccounts: [] };
const SHARED = { kind: 'SHARED', costShare: '50' };
const settle = async () => { for (let i = 0; i < 8; i++) await new Promise(r => setTimeout(r, 0)); };

let store;
let root;
beforeAll(async () => { await setLanguage('sk'); });
beforeEach(async () => {
  setPref('demo', false);
  store = createStore({ adapter: memoryAdapter(), emitter: () => {} });
  await store.open();
  await store.createCompany(COMPANY);
  document.body.innerHTML = '';
  root = document.createElement('main');
  document.body.append(root);
  window.location.hash = '#/inbox';
});

async function invoice(fields = {}) {
  const recognition = { ...emptyRecognition(), format: 'UBL', confidence: 1, fields: {
    kind: 'RECEIVED_INVOICE', supplierName: 'Dodávateľ Vzor s.r.o.', ico: '12345679', icDph: 'SK2023000001', number: 'F1', issueDate: '2026-11-10', currency: 'EUR', net: '100.00', vat: '23.00', total: '123.00', ...fields } };
  return store.insert('documents', draftFromRecognition(recognition, { company: store.company(), today }));
}
const line = (name, unitPrice) => ({ name, qty: '1', unitPrice, vatRate: '23' });
const WITH_FUEL = { lines: [line('Nafta motorová', '100.00')] };
const NO_ITEMS = { breakdown: [{ category: 'S', rate: '23', base: '100.00', vat: '23.00' }] };
const get = (doc) => store.get('documents', doc.id);
const values = (doc, patch = {}) => ({ ...valuesOf(get(doc), { company: store.company() }), ...patch });
const save = (doc, patch) => saveDocument(store, doc, values(doc, patch), { today });
const deductedOf = (doc) => vatRecords(store.list('documents'), '2026-11', store.company()).entries.filter(e => e.docId === doc.id).map(e => e.deductible);
const open = (doc) => { root.innerHTML = ''; renderReview(root, { id: doc.id, route: 'inbox', ctx: {} }); };
const q = (selector) => root.querySelector(selector);
const pick = async (selector, value) => {
  const el = q(selector);
  if (el.type === 'radio') el.checked = true; else el.value = value;
  el.dispatchEvent(new Event('change', { bubbles: true }));
  await settle();
};
const deducted = (amount) => t('receipts.car.deducted', { amount: formatAmount(amount, 'EUR') });

describe('a received invoice with fuel', () => {
  it('is not saved with the full VAT before the car is told, and offers the choice', async () => {
    const doc = await invoice(WITH_FUEL);
    await expect(save(doc)).rejects.toMatchObject({ code: 'RECEIPT_CAR_ASK' });
    expect(get(doc).status).toBe('TO_PROCESS');
    open(doc);
    expect(q('[data-block="car"]').hidden).toBe(false);
    expect(q('[data-car="ask"]').hidden).toBe(false);
    await pick('[data-block="car"] input[type="radio"][value="SHARED"]');
    q('[data-action="apply-car"]').click();
    await settle();
    expect(q('[data-car="deducted"]').textContent).toBe(deducted('11.50'));
    expect(store.company().carUse).toEqual(SHARED);
    await save(doc);
    expect(deductedOf(doc)).toEqual(['11.50']);
  });

  it('shows the deduction it will be saved with once the company said it', async () => {
    await store.updateCompany({ carUse: SHARED });
    const doc = await invoice(WITH_FUEL);
    open(doc);
    expect(q('[data-car="deducted"]').textContent).toBe(deducted('11.50'));
    await save(doc);
    expect(get(doc).lines[0].vatDeduction).toMatchObject({ by: 'CAR_USE', businessShare: '50' });
  });

  it('leaves an invoice without a car alone', async () => {
    const doc = await invoice({ lines: [line('Toner', '100.00')] });
    open(doc);
    expect(q('[data-block="car"]').hidden).toBe(true);
    await save(doc);
    expect(deductedOf(doc)).toEqual(['23.00']);
  });
});

describe('a document read without its items', () => {
  it('is of the car by its expense category', async () => {
    const doc = await invoice(NO_ITEMS);
    await expect(save(doc, { category: 'FUEL' })).rejects.toMatchObject({ code: 'RECEIPT_CAR_ASK' });
    open(doc);
    expect(q('[data-block="car"]').hidden).toBe(true);
    await pick('[data-field="category"] select, select[data-field="category"]', 'FUEL');
    expect(q('[data-block="car"]').hidden).toBe(false);
    await store.updateCompany({ carUse: SHARED });
    await save(doc, { category: 'FUEL' });
    expect(deductedOf(doc)).toEqual(['11.50']);
    expect(get(doc).inbox.carUsed).toBe('SHARED');
  });

  it('keeps the full VAT with another category, or with a name that says what it is', async () => {
    await store.updateCompany({ carUse: SHARED });
    const office = await invoice({ ...NO_ITEMS, number: 'F2' });
    await save(office, { category: 'OFFICE' });
    const two = await invoice({ lines: [line('Toner', '50.00'), line('Papier A4', '50.00')], number: 'F3' });
    await save(two, { category: 'FUEL' });
    expect([deductedOf(office), deductedOf(two)]).toEqual([['23.00'], ['23.00']]);
  });
});

describe('a total typed by hand', () => {
  it.each([['Toner', 'Nafta motorová'], ['Nafta motorová', 'Toner']])('keeps the fuel at half and the rest in full: %s, %s', async (...names) => {
    await store.updateCompany({ carUse: SHARED });
    const doc = await invoice({ lines: names.map(n => line(n, n === 'Toner' ? '5.00' : '100.00')), net: '105.00', vat: '24.15', total: '129.15' });
    await save(doc, { net: '210.00', vat: '48.30', total: '258.30' });
    expect(get(doc).lines.map(l => [l.name, l.unitPrice, l.vatDeduction?.by ?? null])).toEqual([['Nafta motorová', '200.00', 'CAR_USE'], ['Toner', '10.00', null]]);
    expect(deductedOf(doc)).toEqual(['25.30']);
  });

  it('asks for the car when the fuel is not the first line', async () => {
    const doc = await invoice({ lines: [line('Toner', '5.00'), line('Nafta motorová', '100.00')], net: '105.00', vat: '24.15', total: '129.15' });
    await expect(save(doc, { net: '210.00', vat: '48.30', total: '258.30' })).rejects.toMatchObject({ code: 'RECEIPT_CAR_ASK' });
  });
});

describe('the figures of the screen', () => {
  function receipt(items, company) {
    const recognition = recognizeEkasaReceipt({ receiptId: `O-${'0'.repeat(32)}`, issuedAt: '2026-11-10T10:15:00+01:00', seller: { name: 'Vymyslená pumpa s.r.o.', ico: '12345679', icDph: 'SK2023000001' },
      items: items.map(([name, price]) => ({ name, qty: '1', price, vatRate: '23' })), totals: { total: items.reduce((s, [, p]) => s + Number(p), 0).toFixed(2) } });
    return { id: 'r1', ...withCarUse(draftFromRecognition(recognition, { company, today }), company), status: 'PROCESSED', number: 'R1' };
  }

  it.each([
    ['a payer', [['Nafta motorová', '123.00'], ['Toner', '6.15']], {}, { deducted: '12.65', notCost: '61.50' }],
    ['no VAT payer, several lines', [['PARKOVNE', '74.31'], ['DIESEL', '80.72']], { vatMode: 'NONPAYER', icDph: null, carUse: { kind: 'SHARED', costShare: '70' } }, { deducted: null, notCost: '46.51' }],
    ['a sole trader', [['Nafta motorová', '61.27']], { taxpayerType: 'FO', legalForm: 'FO_ZIVNOST', accountingMode: 'SIMPLE' }, { deducted: '5.73', notCost: '30.63' }]
  ])('are those of the return and the books: %s', (_, items, patch, expected) => {
    const company = { id: 'c1', ...COMPANY, carUse: SHARED, ...patch };
    expect(carFigures(receipt(items, company), company)).toEqual(expected);
  });

  it('go below zero on a credit note', () => {
    const company = { id: 'c1', ...COMPANY, carUse: SHARED };
    const doc = { ...receipt([['Nafta motorová', '123.00']], company), kind: 'RECEIVED_CREDIT_NOTE' };
    expect(carFigures(doc, company)).toEqual({ deducted: '-11.50', notCost: '-61.50' });
  });
});
