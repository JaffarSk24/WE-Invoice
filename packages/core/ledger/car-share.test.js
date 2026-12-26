import { describe, it, expect } from 'vitest';
import { entriesForPayment } from './payment-entries.js';
import { planEntrySync } from './sync-plan.js';
import { cashJournal, journalSummary } from './cash-journal.js';
import { flatSummary } from './flat.js';
import { keepsCarUse } from './car-share.js';
import { withCarUse } from '../tax/car-use.js';
import { vatRecords } from '../tax/records.js';
import { sum, round } from '../money/index.js';

const PAYER = { vatMode: 'PAYER', country: 'SK', icDph: 'SK1020304050', taxpayerType: 'FO' };
const PLAIN = { vatMode: 'NONPAYER', taxpayerType: 'FO' };
const SHARED = (costShare = '50') => ({ kind: 'SHARED', costShare });
const FUEL = 'EXPENSE_TAX_OVERHEAD';
const GOODS = 'EXPENSE_TAX_MATERIAL';
const REST = 'EXPENSE_NONTAX';

const fuel = (gross, over = {}) => ({ id: 'l1', name: 'Natural 95', qty: '1', unitPrice: gross, priceType: 'GROSS', vatCategory: 'S', vatRate: '23', supplyKind: 'MATERIAL', accountingCategory: FUEL, ...over });
const pay = (amount, over = {}) => ({ id: 'p1', date: '2026-03-10', amount, method: 'CASH', source: 'MANUAL', ...over });

// The VAT of the line comes from the price with tax, as on a receipt.
const purchase = (lines, payments, over = {}) => ({
  id: 'd1', kind: 'EXPENSE_RECEIPT', status: 'TO_PROCESS', currency: 'EUR', number: 'P1', issueDate: '2026-03-10', taxDate: '2026-03-10', receivedDate: '2026-03-10',
  seller: { name: 'Vymyslená pumpa', icDph: 'SK2020202020', address: { country: 'SK' } }, inbox: { sources: { lines: 'ekasa' } }, lines, payments, ...over
});
const kept = (doc, use = SHARED()) => ({ ...withCarUse(doc, { carUse: use }), status: 'PROCESSED' });
const booked = (doc, company = PAYER) => doc.payments.flatMap(p => entriesForPayment(doc, p, company));
const cols = (entries) => cashJournal(entries, 2026).totals;
const deductedByReturn = (doc) => sum(vatRecords([doc], '2026-03', PAYER).entries.map(e => e.deductible));

describe('a car also used otherwise in the cash books', () => {
  it.each([
    ['48.91', '4.57', '19.89', '24.45'], ['66.08', '6.18', '26.86', '33.04'], ['54.07', '5.06', '21.98', '27.03'], ['44.44', '4.15', '18.07', '22.22'],
    ['53.18', '4.97', '21.62', '26.59'], ['65.78', '6.15', '26.74', '32.89'], ['53.19', '4.97', '21.63', '26.59'], ['40.00', '3.74', '16.26', '20.00']
  ])('splits fuel of %s into the tax %s, the cost %s and %s that is no tax expense', (gross, vat, cost, rest) => {
    const doc = kept(purchase([fuel(gross)], [pay(gross)]));
    const t = cols(booked(doc));
    expect([t.vatOut, t[FUEL], t[REST], t.cashOut]).toEqual([vat, cost, rest, gross]);
    expect(round(deductedByReturn(doc), 2)).toBe(vat);
  });

  it('keeps the tax at half and takes the stated share of the cost', () => {
    const t = cols(booked(kept(purchase([fuel('123')], [pay('123')]), SHARED('80'))));
    expect([t.vatOut, t[FUEL], t[REST]]).toEqual(['11.50', '80.00', '31.50']);
  });

  it('gives a unit that is no VAT payer only the share of the cost', () => {
    const entries = booked(kept(purchase([fuel('48.91')], [pay('48.91')]), SHARED('80')), PLAIN);
    expect(entries.map(e => [e.category, e.amount, e.vat, e.taxRelevant])).toEqual([[FUEL, '39.13', null, true], [REST, '9.78', null, false]]);
  });

  it.each([['BUSINESS_RECORDS'], ['NOT_PASSENGER']])('keeps the full tax and cost for %s', (kind) => {
    const t = cols(booked(kept(purchase([fuel('123')], [pay('123')]), { kind })));
    expect([t.vatOut, t[FUEL], t[REST]]).toEqual(['23.00', '100.00', '0.00']);
  });

  it('leaves the material of a mixed receipt in full', () => {
    const doc = kept(purchase([fuel('40.00'), fuel('24.60', { id: 'l2', name: 'Skrutky', accountingCategory: GOODS })], [pay('64.60')]));
    const entries = booked(doc);
    expect(entries.map(e => [e.category, e.amount, e.vat])).toEqual([[FUEL, '20.00', '3.74'], [GOODS, '24.60', '4.60'], [REST, '20.00', '0.00']]);
    expect(round(deductedByReturn(doc), 2)).toBe('8.34');
  });

  it('joins the part that is no tax expense to lines of that category', () => {
    const doc = kept(purchase([fuel('40.00'), fuel('12.30', { id: 'l2', name: 'Skrutky', accountingCategory: REST })], [pay('52.30')]));
    const entries = booked(doc);
    expect(entries.map(e => [e.category, e.amount, e.vat])).toEqual([[FUEL, '20.00', '3.74'], [REST, '32.30', '2.30']]);
  });

  it('adds partial payments up to the receipt, each to its own amount', () => {
    const paid = ['13.33', '9.99', '25.59'];
    const doc = kept(purchase([fuel('48.91')], paid.map((a, i) => pay(a, { id: `p${i}`, date: `2026-03-1${i}` }))));
    doc.payments.forEach((p, i) => expect(round(sum(entriesForPayment(doc, p, PAYER).map(e => e.amount)), 2)).toBe(paid[i]));
    const t = cols(booked(doc));
    expect([t.vatOut, t[FUEL], t[REST], t.cashOut]).toEqual(['4.57', '19.89', '24.45', '48.91']);
  });

  it('keeps every payment of a mixed receipt whole when it is paid in parts', () => {
    const paid = ['20.01', '14.56', '30.03'];
    const doc = kept(purchase([fuel('40.00'), fuel('24.60', { id: 'l2', name: 'Skrutky', accountingCategory: GOODS })], paid.map((a, i) => pay(a, { id: `p${i}`, date: `2026-03-1${i}` }))));
    doc.payments.forEach((p, i) => expect(round(sum(entriesForPayment(doc, p, PAYER).map(e => e.amount)), 2)).toBe(paid[i]));
    const t = cols(booked(doc));
    expect([t.vatOut, t[REST]]).toEqual(['8.34', '20.00']);
  });

  it('takes a payment rounded to 5 cents as the whole price', () => {
    const doc = kept(purchase([fuel('66.08')], [pay('66.10')], { vatStated: [{ category: 'S', rate: '23', base: '53.72', vat: '12.36' }] }));
    const t = cols(booked(doc));
    expect([t.vatOut, t[FUEL], t[REST], t.cashOut]).toEqual(['6.18', '26.88', '33.04', '66.10']);
  });

  it('splits a bank payment of several purchases by each of them', () => {
    const first = kept(purchase([fuel('48.91')], [pay('48.91', { bankTxId: 'b1' })]));
    const second = { ...kept(purchase([fuel('40.00')], [pay('40.00', { id: 'p2', bankTxId: 'b1' })])), id: 'd2' };
    const t = cols([first, second].flatMap(d => booked(d)));
    expect([t.vatOut, t[FUEL], t[REST], t.cashOut]).toEqual(['8.31', '36.15', '44.45', '88.91']);
  });

  it.each([['1', '40.00', '40.00'], ['1', '40.00', '-40.00'], ['-1', '40.00', '-40.00'], ['-1', '40.00', '40.00']])('mirrors a credit note (quantity %s, price %s, payment %s)', (qty, price, amount) => {
    const doc = kept(purchase([fuel(price, { qty })], [pay(amount)], { kind: 'RECEIVED_CREDIT_NOTE' }));
    const t = cols(booked(doc));
    expect([t.vatOut, t[FUEL], t[REST], t.cashIn]).toEqual(['-3.74', '-16.26', '-20.00', '40.00']);
  });

  it('puts no tax into its column when the return deducts none', () => {
    const foreign = kept(purchase([fuel('40.00')], [pay('40.00')], { seller: { name: 'Vymyslená pumpa AT', icDph: 'ATU12345678', address: { country: 'AT' } } }));
    const t = cols(booked(foreign));
    expect([t.vatOut, t.cashOut]).toEqual(['0.00', '40.00']);
    expect(round(sum([t[FUEL], t[REST]]), 2)).toBe('40.00');
  });

  it('takes the part of the advance out by the whole price', () => {
    const doc = kept(purchase([fuel('123')], [pay('61.50')], { kind: 'RECEIVED_INVOICE', links: [{ kind: 'ADVANCE_DEDUCTION', docId: 'a1', amount: '61.50' }] }));
    const t = cols(booked(doc));
    expect([t.vatOut, t[FUEL], t[REST]]).toEqual(['5.75', '25.00', '30.75']);
  });

  it('converts a purchase in another currency', () => {
    const doc = kept(purchase([fuel('1230')], [pay('1230')], { currency: 'CZK', fxRate: '25' }));
    const t = cols(booked(doc));
    expect([t.vatOut, t[FUEL], t[REST], t.cashOut]).toEqual(['4.60', '20.00', '24.60', '49.20']);
  });

  it('leaves a purchase that kept no answer as it was', () => {
    const own = { vehicle: { category: 'M1', kind: 'RUNNING', use: 'MIXED' }, businessShare: '50' };
    const doc = { ...purchase([fuel('123', { vatDeduction: own })], [pay('123')]), status: 'PROCESSED' };
    expect(keepsCarUse(doc)).toBe(false);
    expect(booked(doc).map(e => [e.category, e.amount, e.vat])).toEqual([[FUEL, '123.00', '23.00']]);
  });

  it('counts only the tax expense in the tax base and nothing under flat-rate expenses', () => {
    const doc = kept(purchase([fuel('123')], [pay('123')]));
    const income = { id: 'i', date: '2026-02-01', direction: 'INCOME', medium: 'BANK', amount: '1000', vat: null, category: 'INCOME_TAX_SERVICES' };
    const s = journalSummary(cols([income, ...booked(doc)]));
    expect([s.taxExpense, s.nonTaxExpense, s.result]).toEqual(['50.00', '61.50', '950.00']);
    expect(flatSummary({ entries: [income, ...booked(doc)], year: 2026 })).toEqual(flatSummary({ entries: [income], year: 2026 }));
  });
});

describe('the automatic entries of a car purchase', () => {
  const doc = kept(purchase([fuel('40.00', { accountingCategory: undefined })], [pay('40.00')]));
  const plan = (entries) => planEntrySync({ documents: [doc], entries, company: PAYER });

  it('replaces the entries booked in full', () => {
    const [full] = entriesForPayment({ ...doc, inbox: {}, lines: doc.lines.map(l => ({ ...l, vatDeduction: undefined })) }, doc.payments[0], PAYER);
    const p = plan([full]);
    expect(p.update).toEqual([{ id: full.id, patch: { amount: '20.00', vat: '3.74' } }]);
    expect(p.insert.map(e => [e.category, e.amount])).toEqual([[REST, '20.00']]);
  });

  it('keeps the other part when the user gives one of them a category', () => {
    const made = plan([]).insert;
    const edited = made.map(e => (e.category === REST ? e : { ...e, category: FUEL, auto: false }));
    expect(plan(edited)).toMatchObject({ insert: [], update: [], remove: [] });
  });

  it('drops the other part when the user wrote the whole payment into one entry', () => {
    const made = plan([]).insert;
    const rest = made.find(e => e.category === REST);
    const edited = made.map(e => (e === rest ? e : { ...e, amount: '40.00', category: FUEL, auto: false }));
    expect(plan(edited).remove).toEqual([rest.id]);
  });
});
