// A self-billed invoice the customer made out for the company is a sale of the company: invented data. Without
// tax it takes the VAT category its customer tells, an Inbox document is offered as one only for an invoice that is
// not a copy of the company's own, a payment in cash is paid as an invoice in eKasa, a sale in another currency
// keeps its ECB rate, it is not sent or copied as the company's own invoice, and every set of sales counts it.
import { describe, it, expect } from 'vitest';
import { applyValues, valuesOf, selfBilledZeroCategory } from './review-values.js';
import { withSelfBilledRate } from './review-fx.js';
import { draftLines, receivedTotals } from '@we-invoice/core';
import { selfBilledForCompany } from '../editor/detail-actions.js';
import { traySummary } from '../documents/tray-summary.js';
import { isSale } from '../dashboard/metrics.js';
import { ekasaManualEntry, ekasaNeeded } from '../../../../packages/core/payments/bank/ekasa-manual.js';
import { registrationTurnover } from '../../../../packages/core/tax/threshold.js';
import { isSaleDoc, isReceivableDoc } from '../../../../packages/core/reports/amounts.js';

const payer = { id: 'co-1', name: 'Vzor s. r. o.', ico: '12345678', icDph: 'SK2020000001', vatMode: 'PAYER', address: { country: 'SK' } };
const blank = { id: 'sb', kind: 'RECEIVED_INVOICE', status: 'PROCESSED', currency: 'EUR', lines: [], totals: null, payments: [], seller: {}, buyer: {} };
const typed = (over) => ({ ...valuesOf(blank), kind: 'SELF_BILLING', supplierName: 'Customer Ltd', ico: '', dic: '', icDph: '', number: 'SB-1', issueDate: '2026-11-30', total: '250.00', vat: '0', net: '250.00', ...over });
const category = (over, company = payer) => applyValues(blank, typed(over), { company }).totals.breakdown[0].category;

describe('a self-billed invoice is a sale of the company', () => {
  it('takes the VAT category of a sale without tax from its customer', () => {
    expect(category({ icDph: 'IE1234567T' })).toBe('AE');
    expect(category({ icDph: 'EL123456789' })).toBe('AE');
    expect(category({ icDph: '' })).toBe('E');
    expect(category({ icDph: 'SK2020000002' })).toBe('E');
    expect(category({ icDph: 'IE1234567T' }, { ...payer, vatMode: 'NONE', icDph: null })).toBe('O');
    expect(selfBilledZeroCategory({ name: 'Customer Inc', address: { country: 'US' } }, true)).toBe('O');
  });

  it('takes the category of its customer on the lines the Inbox drafted, also when the amounts stay', () => {
    const drafted = (fields) => {
      const doc = { ...blank, status: 'TO_PROCESS', seller: { name: payer.name, ico: payer.ico }, buyer: { name: 'Customer Ltd' }, lines: draftLines(fields, { lineName: 'Services' }) };
      return { ...doc, totals: receivedTotals(doc, fields) };
    };
    const sale = (doc) => applyValues(doc, { ...valuesOf(doc, { company: payer }), kind: 'SELF_BILLING', supplierName: 'Customer Ltd', icDph: 'IE1234567T', number: 'SB-1', issueDate: '2026-11-30' }, { company: payer });
    // Only the total recognised: one line O, breakdown O.
    const onlyTotal = drafted({ total: '250.00' });
    expect(onlyTotal.lines[0].vatCategory).toBe('O');
    const first = sale(onlyTotal);
    expect(first.lines.map(l => [l.vatCategory, l.vatRate])).toEqual([['AE', null]]);
    expect(first.totals.breakdown.map(b => [b.category, b.base, b.vat])).toEqual([['AE', '250.00', '0.00']]);
    expect(first.totals).toMatchObject({ net: '250.00', vat: '0.00', payable: '250.00' });
    // Net and a zero VAT recognised: one line S without a rate, no breakdown.
    const zeroVat = drafted({ total: '250.00', net: '250.00', vat: '0.00' });
    expect(zeroVat.lines[0]).toMatchObject({ vatCategory: 'S', vatRate: null });
    const second = sale(zeroVat);
    expect(second.lines.map(l => [l.vatCategory, l.vatRate])).toEqual([['AE', null]]);
    expect(second.totals.breakdown.map(b => [b.category, b.base, b.vat])).toEqual([['AE', '250.00', '0.00']]);
    // A Slovak customer keeps the exempt supply; a line with its rate is left as it is.
    const slovak = applyValues(zeroVat, { ...valuesOf(zeroVat, { company: payer }), kind: 'SELF_BILLING', supplierName: 'Odberatel s. r. o.', icDph: 'SK2020000002', number: 'SB-2', issueDate: '2026-11-30' }, { company: payer });
    expect(slovak.totals.breakdown.map(b => b.category)).toEqual(['E']);
    const taxed = drafted({ total: '123.00', net: '100.00', vat: '23.00', breakdown: [{ category: 'S', rate: '23', base: '100.00', vat: '23.00' }] });
    expect(sale(taxed).lines.map(l => [l.vatCategory, l.vatRate])).toEqual([['S', '23']]);
    // A category the e-invoice states on its lines stays, also when it differs from the one of the customer.
    for (const [category, icDph] of [['K', 'IE1234567T'], ['G', 'IE1234567T'], ['AE', 'SK2020000002']]) {
      const stated = { ...blank, status: 'TO_PROCESS', seller: { name: payer.name, ico: payer.ico }, buyer: { name: 'Customer Ltd' }, lines: [{ kind: 'ITEM', name: 'Goods', quantity: '1', unitPrice: '250.00', vatCategory: category, vatRate: null }] };
      const withTotals = { ...stated, totals: receivedTotals(stated, { total: '250.00', net: '250.00', vat: '0.00', breakdown: [{ category, rate: null, base: '250.00', vat: '0.00' }] }) };
      const out = applyValues(withTotals, { ...valuesOf(withTotals, { company: payer }), kind: 'SELF_BILLING', supplierName: 'Customer Ltd', icDph, number: 'SB-3', issueDate: '2026-11-30' }, { company: payer });
      expect(out.lines.map(l => l.vatCategory)).toEqual([category]);
      expect(out.totals.breakdown.map(b => b.category)).toEqual([category]);
    }
  });

  it('is offered from the Inbox only for an invoice that is not a copy of the company own one', () => {
    const inbox = (over) => ({ ...blank, status: 'TO_PROCESS', seller: { name: payer.name, ico: payer.ico }, buyer: { name: 'Customer s. r. o.', ico: '87654321' }, ...over });
    expect(valuesOf(inbox({}), { company: payer }).kind).toBe('SELF_BILLING');
    expect(valuesOf(inbox({ inbox: { invoiceTypeCode: '389' } }), { company: payer }).kind).toBe('SELF_BILLING');
    expect(valuesOf(inbox({ inbox: { invoiceTypeCode: '380' } }), { company: payer }).kind).toBe('RECEIVED_INVOICE');
    const note = valuesOf(inbox({ kind: 'RECEIVED_CREDIT_NOTE' }), { company: payer });
    expect(note.kind).toBe('RECEIVED_CREDIT_NOTE');
    expect(note.supplierName).toBe(payer.name);
  });

  it('is paid in cash as an invoice in eKasa: its number and amount, no VAT lines', () => {
    const doc = { kind: 'SELF_BILLING', number: 'SB-1', currency: 'EUR', seller: { name: payer.name }, buyer: { name: 'Customer s. r. o.' }, totals: { net: '100.00', vat: '23.00', gross: '123.00', breakdown: [{ category: 'S', rate: '23', base: '100.00', vat: '23.00' }] } };
    const payment = { id: 'p1', date: '2026-11-30', amount: '123.00', method: 'CASH' };
    expect(ekasaNeeded(doc, payment, payer)).toBe(true);
    const entry = ekasaManualEntry(doc, payment, payer);
    expect(entry.invoicePayment).toBe(true);
    expect(entry.vatLines).toEqual([]);
  });

  it('keeps the ECB rate of its tax point when it is in another currency', async () => {
    const asked = [];
    const fetchRate = async (currency, date) => { asked.push([currency, date]); return { rate: '25.100', date: '2026-11-27' }; };
    const values = await withSelfBilledRate(blank, typed({ currency: 'CZK', taxDate: '2026-11-30', total: '25000.00', net: '25000.00' }), fetchRate);
    expect(asked).toEqual([['CZK', '2026-11-30']]);
    const sale = { ...applyValues(blank, values, { company: { ...payer, vatMode: 'NONE', icDph: null } }), status: 'ISSUED' };
    expect(sale).toMatchObject({ fxRate: '25.100', fxRateDate: '2026-11-27', fxSource: 'ECB' });
    const turnover = registrationTurnover([sale], '2026-12-14');
    expect(turnover.problems || []).not.toContain('TAX_FX_RATE_MISSING');
    expect(Number(turnover.yearToDate)).toBeGreaterThan(0);
    expect(await withSelfBilledRate(blank, typed({}), fetchRate)).toEqual(typed({}));
    expect(asked.length).toBe(1);
  });

  it('is not sent, copied or edited as an invoice of the company when the customer made it out', () => {
    expect(selfBilledForCompany({ kind: 'SELF_BILLING', seller: { ico: '12 345 678' } }, payer)).toBe(true);
    expect(selfBilledForCompany({ kind: 'SELF_BILLING', seller: { ico: '99999999' }, buyer: { ico: payer.ico } }, payer)).toBe(false);
    expect(selfBilledForCompany({ kind: 'INVOICE', seller: { ico: payer.ico } }, payer)).toBe(false);
  });

  it('counts as a sale and a receivable in the threshold, the reports, the dashboard and the tray', () => {
    const sale = { id: 's1', kind: 'SELF_BILLING', status: 'ISSUED', currency: 'EUR', issueDate: '2026-03-02', taxDate: '2026-03-02', dueDate: '2026-12-31',
      seller: { name: payer.name, ico: payer.ico }, buyer: { name: 'Odberatel s. r. o.', ico: '87654321', address: { country: 'SK' } }, payments: [],
      lines: [{ id: 'l1', kind: 'ITEM', name: 'Goods', qty: '1', unitPrice: '1000.00', vatRate: '0', vatCategory: 'O' }],
      totals: { net: '1000.00', vat: '0.00', gross: '1000.00', payable: '1000.00', breakdown: [{ category: 'O', rate: '0', base: '1000.00', vat: '0.00' }] } };
    expect(Number(registrationTurnover([sale], '2026-12-14').yearToDate)).toBe(1000);
    expect(isSaleDoc(sale)).toBe(true);
    expect(isReceivableDoc(sale)).toBe(true);
    expect(isSale(sale)).toBe(true);
    expect(traySummary([sale], payer, '2026-06-01').dueTotal).toBe('1000.00');
  });
});
