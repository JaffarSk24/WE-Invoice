// @vitest-environment happy-dom
// The car of a purchase typed by hand: with fuel or another cost of a car it
// asks like a scanned one before it is saved and follows the setting of the
// company.
// Invented company, suppliers and amounts.
import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { vatRecords } from '@we-invoice/core';
import { setLanguage, t } from '../../i18n/index.js';
import { createStore, memoryAdapter } from '../../store/index.js';
import { setPref } from '../../prefs.js';
import { renderReview } from './review-view.js';
import { formatAmount } from '../../components/decimal.js';

const COMPANY = { name: 'Skúšobná s.r.o.', legalForm: 'SRO', taxpayerType: 'PO', vatMode: 'PAYER', vatPeriod: 'MONTH', accountingMode: 'EXTERNAL', ico: '87654321', icDph: 'SK2020000004', bankAccounts: [] };
const SHARED = { kind: 'SHARED', costShare: '50' };
const settle = async () => { for (let i = 0; i < 12; i++) await new Promise(r => setTimeout(r, 0)); };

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
  window.location.hash = '#/received/new';
});

const q = (selector) => root.querySelector(selector);
const input = (name) => q(`input[data-field="${name}"], select[data-field="${name}"], textarea[data-field="${name}"]`);
async function type(fields) {
  for (const [name, value] of Object.entries(fields)) {
    input(name).value = value;
    input(name).dispatchEvent(new Event('change', { bubbles: true }));
  }
  await settle();
}
const BILL = { supplierName: 'Dodávateľ Vzor s.r.o.', icDph: 'SK2023000001', number: 'F1', issueDate: '2026-11-10', currency: 'EUR', net: '100.00', vat: '23.00', total: '123.00' };
async function typeIn(fields, kind = 'RECEIVED_INVOICE') {
  root.innerHTML = '';
  renderReview(root, { id: 'new', route: 'received', ctx: {}, newKind: kind });
  await type({ ...BILL, ...(kind === 'EXPENSE_RECEIPT' ? { paymentMethod: 'CARD' } : {}), ...fields });
}
const choose = async (kind) => {
  const radio = q(`[data-block="car"] input[type="radio"][value="${kind}"]`);
  radio.checked = true;
  radio.dispatchEvent(new Event('change', { bubbles: true }));
  await settle();
};
const save = async () => { q('[data-action="save"]').click(); await settle(); };
const saved = () => store.list('documents');
// The period of the deduction follows the day of receipt, which is the day the test runs.
const deducted = () => vatRecords(saved(), saved()[0].vatDeductionPeriod, store.company()).entries.map(e => e.deductible);

describe('a purchase typed by hand', () => {
  it.each(['RECEIVED_INVOICE', 'EXPENSE_RECEIPT'])('with fuel is not saved before the car is told, then follows the answer (%s)', async (kind) => {
    await typeIn({}, kind);
    expect(q('[data-block="car"]').hidden).toBe(true);
    await type({ category: 'FUEL' });
    expect([q('[data-block="car"]').hidden, q('[data-car="ask"]').hidden]).toEqual([false, false]);
    await save();
    expect(saved()).toEqual([]);
    await choose('SHARED');
    await save();
    expect(store.company().carUse).toEqual(SHARED);
    expect(deducted()).toEqual(['11.50']);
    expect(saved()[0].inbox.carUsed).toBe('SHARED');
    expect(saved()[0].lines[0].vatDeduction).toMatchObject({ by: 'CAR_USE', businessShare: '50' });
  });

  it('asks before the amounts are typed, and keeps a choice for this purchase alone', async () => {
    await typeIn({ category: 'CAR', total: '', net: '', vat: '' });
    expect(q('[data-car="ask"]').hidden).toBe(false);
    q('[data-car="remember"]').checked = false;
    await choose('SHARED');
    q('[data-action="apply-car"]').click();
    await settle();
    await type({ net: '100.00', vat: '23.00', total: '123.00' });
    expect(q('[data-car="deducted"]').textContent).toBe(t('receipts.car.deducted', { amount: formatAmount('11.50', 'EUR') }));
    await save();
    expect(store.company().carUse).toBeUndefined();
    expect(deducted()).toEqual(['11.50']);
  });

  it('follows the setting of the company while the category changes', async () => {
    await store.updateCompany({ carUse: { kind: 'SHARED', costShare: '80' } });
    await typeIn({ category: 'FUEL' });
    expect(q('[data-car="ask"]').hidden).toBe(true);
    await type({ category: 'OFFICE' });
    expect(q('[data-block="car"]').hidden).toBe(true);
    await type({ category: 'FUEL' });
    await save();
    expect(deducted()).toEqual(['11.50']);
    expect(saved()[0].lines[0].vatDeduction).toMatchObject({ by: 'CAR_USE', businessShare: '80' });
  });

  it('mirrors a credit note of fuel and shows its figures', async () => {
    await store.updateCompany({ carUse: SHARED });
    await typeIn({ category: 'FUEL' }, 'RECEIVED_CREDIT_NOTE');
    expect(q('[data-car="not-cost"]').textContent).toBe(t('receipts.car.notCost', { amount: formatAmount('-61.50', 'EUR') }));
    await save();
    expect(deducted()).toEqual(['-11.50']);
  });

  it('without a car is saved as before', async () => {
    await store.updateCompany({ carUse: SHARED });
    await typeIn({ category: 'OFFICE' });
    expect(q('[data-block="car"]').hidden).toBe(true);
    await save();
    expect(deducted()).toEqual(['23.00']);
    expect(saved()[0].inbox ?? null).toBeNull();
  });
});
