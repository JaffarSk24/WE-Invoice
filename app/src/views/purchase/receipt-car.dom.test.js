// @vitest-environment happy-dom
// The car of a receipt with fuel: asked once in the review, remembered for the
// company, the VAT deducted by half and the share of the cost told, a choice of
// its own on one receipt, a changed setting put on the waiting receipts only.
// Invented company, shop and receipts.
import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { vatRecords } from '@we-invoice/core';
import { setLanguage, t } from '../../i18n/index.js';
import { createStore, memoryAdapter } from '../../store/index.js';
import { setPref } from '../../prefs.js';
import { intakeFile } from './intake.js';
import { saveDocument } from './review-actions.js';
import { valuesOf } from './review-values.js';
import { carFigures, applyCarUseToWaiting } from './receipt-car.js';
import { renderReview } from './review-view.js';
import { carUseBlock } from '../settings/company-section-car.js';
import { formatAmount } from '../../components/decimal.js';

const today = '2026-11-20';
const COMPANY = {
  name: 'Skúšobná s.r.o.', legalForm: 'SRO', taxpayerType: 'PO', vatMode: 'PAYER', vatPeriod: 'MONTH', accountingMode: 'EXTERNAL',
  ico: '87654321', icDph: 'SK2020000004', bankAccounts: [{ id: 'ba1', name: 'Bežný', iban: 'SK3100000000000000000001', currency: 'EUR' }]
};
const item = (name, price, vatRate = '23') => ({ name, qty: '1', price, vatRate });
const FUEL = item('Nafta motorová', '123.00'); const PAPER = item('Toner', '6.15');
const ROLL = item('Bageta so šunkou', '2.38', '19');
const SHARED = { kind: 'SHARED', costShare: '50' };
const settle = async () => { for (let i = 0; i < 8; i++) await new Promise(r => setTimeout(r, 0)); };

let store;
let root;
let count = 0;

async function company(patch = {}) {
  store = createStore({ adapter: memoryAdapter(), emitter: () => {} });
  await store.open();
  await store.createCompany({ ...COMPANY, ...patch });
}
beforeAll(async () => { await setLanguage('sk'); });
beforeEach(async () => {
  setPref('demo', false);
  await company();
  document.body.innerHTML = '';
  root = document.createElement('main');
  document.body.append(root);
  window.location.hash = '#/inbox';
});

const sumOf = (items) => (items.reduce((s, i) => s + Math.round(Number(i.price) * 100), 0) / 100).toFixed(2);
function answerOf(items, icDph = 'SK2023000001') {
  count += 1;
  return {
    receiptId: `O-${String(count).padStart(32, '0')}`, okp: null, issuedAt: '2026-11-10T10:15:00+01:00',
    seller: { name: 'Vymyslená pumpa s.r.o.', ico: '12345679', icDph }, items, totals: { total: sumOf(items) }
  };
}
const transportOf = (answer) => ({ gatewayUrl: (p) => p, async http() { return { status: 200, ok: true, json: async () => answer }; } });
const reader = async () => ({ kind: 'IMAGE', found: { xml: [], qr: [], text: '', ocrText: '' }, pages: [[]], canvases: [] });
const file = () => ({ name: `blok-${count}.jpg`, type: 'image/jpeg', size: 1, arrayBuffer: async () => new TextEncoder().encode(`car${count}`).buffer });

async function scan(items, icDph) {
  const answer = answerOf(items, icDph);
  return (await intakeFile(file(), { store, today, readFile: reader, paper: async () => null, knownQr: answer.receiptId, transport: transportOf(answer) })).doc;
}
const confirm = (doc) => saveDocument(store, doc, valuesOf(get(doc)), { today });
const get = (doc) => store.get('documents', doc.id);
const lineOf = (doc, name) => get(doc).lines.find(l => l.name === name);
const deductedOf = (doc) => vatRecords(store.list('documents'), '2026-11', store.company()).entries
  .filter(e => e.docId === doc.id).reduce((s, e) => s + Math.round(Number(e.deductible) * 100), 0) / 100;
const open = (doc) => { root.innerHTML = ''; renderReview(root, { id: doc.id, route: 'inbox', ctx: {} }); };
const q = (selector) => root.querySelector(selector);
const click = async (selector) => { q(selector).click(); await settle(); };
const pick = async (selector, value) => {
  const el = q(selector);
  if (el.type === 'radio' || el.type === 'checkbox') el.checked = value; else el.value = value;
  el.dispatchEvent(new Event('change', { bubbles: true }));
  await settle();
};
const kind = (value) => pick(`[data-block="car"] input[type="radio"][value="${value}"]`, true);
const figure = (name) => q(`[data-car="${name}"]`).textContent, text = (key, amount) => t(key, { amount: formatAmount(amount, 'EUR') });

describe('the car is not told yet', () => {
  it('keeps a receipt with fuel waiting: nothing deducted in full in silence', async () => {
    const doc = await scan([FUEL]);
    open(doc);
    expect(q('[data-block="car"]').hidden).toBe(false);
    expect(q('[data-car="ask"]').hidden).toBe(false);
    expect(q('[data-car="not-cost"]').hidden).toBe(true);
    expect(q('[data-car="remember"]').checked).toBe(true);
    await expect(confirm(doc)).rejects.toMatchObject({ code: 'RECEIPT_CAR_ASK' });
    expect(get(doc).status).toBe('TO_PROCESS');
    // Nothing chosen: the button of the review leaves it waiting too.
    await click('[data-action="save"]');
    expect(get(doc).status).toBe('TO_PROCESS');
  });

  it('says that nothing is deducted when the seller in eKasa has no IČ DPH, and deducts nothing', async () => {
    const without = await scan([PAPER], null); open(without);
    expect(q('[data-notice="no-deduction"]').textContent).toBe(t('receipts.reason.RECEIPT_NO_DEDUCTION'));
    await confirm(without);
    expect(deductedOf(without)).toBe(0);
    const fuel = await scan([FUEL], null); open(fuel);
    await pick('input[value="SHARED"]', true); await click('[data-action="apply-car"]');
    expect(q('[data-car="deducted"]').textContent).toContain('0,00');
    expect(deductedOf(fuel)).toBe(0);
    const withId = await scan([PAPER]); open(withId);
    expect(q('[data-notice="no-deduction"]')).toBeNull();
  });

  it('asks nothing of a receipt without an item of a car', async () => {
    const doc = await scan([PAPER]);
    open(doc);
    expect(q('[data-block="car"]')).toBeNull();
    expect((await confirm(doc)).status).not.toBe('TO_PROCESS');
  });
});

describe('the answer of the review', () => {
  it('is remembered, halves the VAT, tells the figures and lets the receipt through', async () => {
    const doc = await scan([FUEL, PAPER, ROLL]);
    open(doc);
    await kind('SHARED');
    await click('[data-action="apply-car"]');
    expect(store.company().carUse).toEqual(SHARED);
    expect(lineOf(doc, 'Nafta motorová').vatDeduction).toMatchObject({ businessShare: '50', by: 'CAR_USE' });
    expect(lineOf(doc, 'Toner').vatDeduction).toBeUndefined();
    expect(q('[data-car="ask"]').hidden).toBe(true);
    // 123.00 of fuel: 11.50 deducted; 11.50 of VAT and 50.00 of the price are no tax cost. The toner is deducted in full.
    expect(figure('deducted')).toBe(text('receipts.car.deducted', '12.65'));
    expect(figure('not-cost')).toBe(text('receipts.car.notCost', '61.50'));
    await pick('select[data-field="paymentMethod"]', 'CARD');
    await click('[data-action="save"]');
    const saved = get(doc);
    expect(saved.status).not.toBe('TO_PROCESS');
    expect(saved.totals.gross).toBe('129.15');
    expect(deductedOf(saved)).toBe(12.65);
  });

  it('follows the items switched off and on beside it', async () => {
    await store.updateCompany({ carUse: SHARED });
    const doc = await scan([FUEL, PAPER]);
    open(doc);
    const paper = get(doc).inbox.items.rows.find(r => r.name === 'Toner');
    await pick(`[data-item-check="${paper.id}"]`, false);
    expect(figure('deducted')).toBe(text('receipts.car.deducted', '11.50'));
    const fuel = get(doc).inbox.items.rows.find(r => r.name === 'Nafta motorová');
    await pick(`[data-item-check="${paper.id}"]`, true);
    await pick(`[data-item-check="${fuel.id}"]`, false);
    expect(q('[data-block="car"]').hidden).toBe(true);
    await pick(`[data-item-check="${fuel.id}"]`, true);
    expect(lineOf(doc, 'Nafta motorová').vatDeduction.businessShare).toBe('50');
  });

  it('applies a choice not yet applied when the receipt is saved', async () => {
    const doc = await scan([FUEL]);
    open(doc);
    await kind('SHARED');
    await pick('[data-car="share"]', '80');
    await pick('select[data-field="paymentMethod"]', 'CARD');
    await click('[data-action="save"]');
    expect(store.company().carUse).toEqual({ kind: 'SHARED', costShare: '80' });
    expect(get(doc).status).not.toBe('TO_PROCESS');
    expect(carFigures(get(doc), store.company())).toEqual({ deducted: '11.50', notCost: '31.50' });
  });

  it('keeps a choice of its own on one receipt, the company unchanged', async () => {
    await store.updateCompany({ carUse: SHARED });
    const doc = await scan([FUEL]);
    open(doc);
    expect(q('[data-car="remember"]').checked).toBe(false);
    await kind('NOT_PASSENGER');
    await click('[data-action="apply-car"]');
    expect(store.company().carUse).toEqual(SHARED);
    expect(get(doc).inbox.carUse).toEqual({ kind: 'NOT_PASSENGER' });
    expect(lineOf(doc, 'Nafta motorová').vatDeduction).toBeUndefined();
    expect(figure('deducted')).toBe(text('receipts.car.deducted', '23.00'));
    expect(figure('not-cost')).toBe(text('receipts.car.notCost', '0.00'));
  });

  it('refuses a share that is no percent', async () => {
    const doc = await scan([FUEL]);
    open(doc);
    await kind('SHARED');
    await pick('[data-car="share"]', 'OWN');
    await pick('[data-car="own"]', '120');
    await click('[data-action="apply-car"]');
    expect(store.company().carUse).toBeUndefined();
  });

  it('asks on each receipt when the company says so', async () => {
    await store.updateCompany({ carUse: { kind: 'ASK' } });
    const doc = await scan([FUEL]);
    await expect(confirm(doc)).rejects.toMatchObject({ code: 'RECEIPT_CAR_ASK' });
    open(doc);
    await kind('BUSINESS_RECORDS');
    await click('[data-action="apply-car"]');
    expect(store.company().carUse).toEqual({ kind: 'ASK' });
    expect(get(doc).inbox.carUse).toEqual({ kind: 'BUSINESS_RECORDS' });
    expect(carFigures(get(doc), store.company())).toEqual({ deducted: '23.00', notCost: '0.00' });
  });
});

describe('a company that told its car', () => {
  beforeEach(async () => { await store.updateCompany({ carUse: SHARED }); });

  // Fuel receipts of invented amounts: gross, VAT deducted, the part that is no tax cost. The deductible cost is the rest.
  const MONTH = [['61.27', '5.73', '30.63'], ['40.00', '3.74', '20.00'], ['72.35', '6.77', '36.17'], ['55.01', '5.14', '27.50']];
  it('takes fuel receipts through by itself, to the cent', async () => {
    for (const [gross, vat, notCost] of MONTH) {
      const saved = await confirm(await scan([item('Natural 95', gross)]));
      const figures = carFigures(saved, store.company());
      expect(Number(figures.deducted)).toBe(deductedOf(saved));
      expect([gross, figures.deducted, figures.notCost]).toEqual([gross, vat, notCost]);
    }
  });

  it('changes the waiting receipts with the setting and leaves a processed one', async () => {
    const processed = await confirm(await scan([FUEL]));
    const waiting = await scan([FUEL]);
    const before = JSON.stringify(get(processed));
    await store.updateCompany({ carUse: { kind: 'NOT_PASSENGER' } });
    await applyCarUseToWaiting(store);
    expect(lineOf(waiting, 'Nafta motorová').vatDeduction).toBeUndefined();
    expect(JSON.stringify(get(processed))).toBe(before);
    await store.updateCompany({ carUse: SHARED });
    await applyCarUseToWaiting(store);
    expect(lineOf(waiting, 'Nafta motorová').vatDeduction.businessShare).toBe('50');
  });

  it('is changed in the settings, the waiting receipts with it', async () => {
    const doc = await scan([FUEL]);
    root.append(carUseBlock(store.company()));
    await pick('#company-car-use input[value="NOT_PASSENGER"]', true);
    await click('#company-car-use-save');
    expect(store.company().carUse).toEqual({ kind: 'NOT_PASSENGER' });
    expect(lineOf(doc, 'Nafta motorová').vatDeduction).toBeUndefined();
  });
});

describe('other units', () => {
  const LEFT_OUT = { vatMode: 'NONPAYER', icDph: null };

  it('asks a sole trader with books here that pays no VAT and tells the share of the cost only', async () => {
    await company({ ...LEFT_OUT, legalForm: 'FO_ZIVNOST', taxpayerType: 'FO', accountingMode: 'SIMPLE' });
    const doc = await scan([FUEL]);
    await expect(confirm(doc)).rejects.toMatchObject({ code: 'RECEIPT_CAR_ASK' });
    open(doc);
    await kind('SHARED');
    await pick('[data-car="share"]', '80');
    await click('[data-action="apply-car"]');
    expect(q('[data-car="deducted"]').hidden).toBe(true);
    expect(figure('not-cost')).toBe(text('receipts.car.notCost', '24.60'));
    expect((await confirm(doc)).status).not.toBe('TO_PROCESS');
  });

  it('asks nothing where the answer changes nothing: no VAT and no books kept here', async () => {
    await company(LEFT_OUT);
    const doc = await scan([FUEL]);
    open(doc);
    expect(q('[data-block="car"]')).toBeNull();
    expect(carUseBlock(store.company())).toBeNull();
    expect((await confirm(doc)).status).not.toBe('TO_PROCESS');
  });

  it('deducts fuel of a van in full', async () => {
    await store.updateCompany({ carUse: { kind: 'NOT_PASSENGER' } });
    expect(deductedOf(await confirm(await scan([FUEL])))).toBe(23);
  });

  it('halves the VAT for a sole trader as for a company', async () => {
    await company({ name: 'Ján Skúšobný', legalForm: 'FO_ZIVNOST', taxpayerType: 'FO', accountingMode: 'SIMPLE', carUse: SHARED });
    expect(deductedOf(await confirm(await scan([FUEL])))).toBe(11.5);
  });
});
