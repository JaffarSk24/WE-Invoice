// A VAT payer buying from a supplier who applies the cash scheme (222/2004 § 68d): the invoice says "daň sa uplatňuje na základe prijatia
// platby", the supplier's tax arises as he is paid (§ 68d ods. 4) and so does the buyer's right to deduct (§ 49 ods. 1), in proportion to
// each payment and not before the invoice is received (§ 51 ods. 1 písm. a)). A credit note lowers the deduction the day it is received (§ 53 ods. 1 písm. a), see supplier-cash-credit.test.js). Invented data throughout.
import { describe, it, expect } from 'vitest';
import { vatRecords } from './records.js';
import { buildKv } from './kv.js';
import { round, sum } from '../money/index.js';

const me = { name: 'Me', icDph: 'SK2020123457', address: { country: 'SK' } };
const supplier = { name: 'Cash Supplier', icDph: 'SK2021234567', address: { country: 'SK' } };
const company = (vatPeriod = 'MONTH') => ({ id: 'c', name: 'Me', vatMode: 'PAYER', vatPeriod, icDph: me.icDph, address: { country: 'SK' }, closedPeriods: [] });
const line = (unitPrice) => ({ id: 'l', name: 'Repair', qty: '1', unitPrice, vatRate: '23', vatCategory: 'S' });
const bill = (id, over) => ({
  id, number: id, kind: 'RECEIVED_INVOICE', status: 'ISSUED', currency: 'EUR', issueDate: '2026-03-05', taxDate: '2026-03-05', receivedDate: '2026-03-10',
  dueDate: '2026-03-20', seller: supplier, buyer: me, links: [], payments: [], supplierCashBasis: true, ...over
});
const pay = (id, date, amount) => ({ id, date, amount, currency: 'EUR' });
// 1000.00 + 230.00: 300.00 paid before the invoice came, 615.00 in April, 315.00 in June; a credit note of 100.00 + 23.00 received in July (§ 53 ods. 1 písm. a)), half refunded in August.
const invoice = bill('I1', { lines: [line('1000.00')], payments: [pay('p1', '2026-02-25', '300.00'), pay('p2', '2026-04-15', '615.00'), pay('p3', '2026-06-02', '315.00')] });
const note = bill('C1', { kind: 'RECEIVED_CREDIT_NOTE', supplierCashBasis: undefined, receivedDate: '2026-07-05', lines: [line('-100.00')],
  links: [{ kind: 'CORRECTS', docId: 'I1' }], payments: [pay('r1', '2026-08-10', '61.50')] });
const unpaid = bill('I2', { lines: [line('100.00')] });
const documents = [invoice, note, unpaid];
const deduction = (key, c = company()) => round(sum(vatRecords(documents, key, c).entries.filter(e => e.direction === 'IN').map(e => e.deductible)), 2);

describe('received invoice of a supplier under the cash scheme', () => {
  it('deducts each payment in its period, in proportion, not before the invoice is received', () => {
    const months = Array.from({ length: 9 }, (_, i) => `2026-0${i + 1}`);
    expect(months.map(m => deduction(m))).toEqual(['0.00', '0.00', '56.10', '115.00', '0.00', '58.90', '-23.00', '0.00', '0.00']);
    const march = vatRecords(documents, '2026-03', company()).entries.find(e => e.docId === 'I1');
    expect(march).toMatchObject({ date: '2026-03-10', paymentId: 'p1', base: '243.90', deductible: '56.10' });
  });

  it('follows the payments in a quarterly return as well', () => {
    expect(['2026-Q1', '2026-Q2', '2026-Q3'].map(q => deduction(q, company('QUARTER')))).toEqual(['56.10', '173.90', '-23.00']);
  });

  it('lists the paid share in KV B.2 and the credit note in the month it is received', () => {
    const april = buildKv(vatRecords(documents, '2026-04', company()), { company: company() });
    expect(april.sections.B2.map(r => [r.docId, r.base, r.deductible])).toEqual([['I1', '500.00', '115.00']]);
    const july = buildKv(vatRecords(documents, '2026-07', company()), { company: company() });
    expect([...july.sections.B2, ...july.sections.C2].map(r => [r.docId, r.base, r.deductible])).toEqual([['C1', '-100.00', '-23.00']]);
  });

  it('deducts nothing of an unpaid invoice', () => {
    expect(['2026-03', '2026-06'].some(m => vatRecords(documents, m, company()).entries.some(e => e.docId === 'I2'))).toBe(false);
  });

  it('keeps an invoice without the flag deducted on receipt', () => {
    const plain = { ...invoice, supplierCashBasis: false };
    expect(round(sum(vatRecords([plain], '2026-03', company()).entries.map(e => e.deductible)), 2)).toBe('230.00');
  });
});
