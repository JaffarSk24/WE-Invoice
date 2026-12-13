// A buyer deducts from a supplier under the cash scheme (222/2004 § 68d) by the payments (§ 68d ods. 4, § 49 ods. 1), but a credit note
// lowers the deduction in the period the buyer received it (§ 53 ods. 1 písm. a), ods. 2 písm. a) bod 1): the invoice and its credit
// notes count together as the VAT share of the smaller of the net money paid and the corrected gross. A returned payment is a negative
// payment of the invoice. Invented data throughout.
import { describe, it, expect } from 'vitest';
import { vatRecords } from './records.js';
import { round, sum } from '../money/index.js';

const me = { name: 'Me', icDph: 'SK2020123457', address: { country: 'SK' } };
const supplier = { name: 'Cash Supplier', icDph: 'SK2021234567', address: { country: 'SK' } };
const company = { id: 'c', name: 'Me', vatMode: 'PAYER', vatPeriod: 'MONTH', icDph: me.icDph, address: { country: 'SK' }, closedPeriods: [] };
const line = (unitPrice) => ({ id: 'l', name: 'Repair', qty: '1', unitPrice, vatRate: '23', vatCategory: 'S' });
const bill = (id, over) => ({
  id, number: id, kind: 'RECEIVED_INVOICE', status: 'ISSUED', currency: 'EUR', issueDate: '2026-04-01', taxDate: '2026-04-01', receivedDate: '2026-04-05',
  dueDate: '2026-04-20', seller: supplier, buyer: me, links: [], payments: [], supplierCashBasis: true, ...over
});
const pay = (id, date, amount) => ({ id, date, amount, currency: 'EUR' });
const credit = (refunds) => bill('C1', { kind: 'RECEIVED_CREDIT_NOTE', supplierCashBasis: undefined, receivedDate: '2026-07-05', lines: [line('-100.00')],
  links: [{ kind: 'CORRECTS', docId: 'I1' }], payments: refunds });
const months = ['2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09'];
const deductions = (documents) => months.map(m => round(sum(vatRecords(documents, m, company).entries.filter(e => e.direction === 'IN').map(e => e.deductible)), 2));

describe('credit note of a supplier under the cash scheme', () => {
  const invoice = bill('I1', { lines: [line('1000.00')], payments: [pay('p1', '2026-04-15', '1230.00')] });

  it('lowers the deduction in the month the credit note is received, whenever the refund comes', () => {
    expect(deductions([invoice, credit([pay('r1', '2026-08-10', '123.00')])])).toEqual(['230.00', '0.00', '0.00', '-23.00', '0.00', '0.00']);
  });

  it('lowers it from the month of receipt although nothing is refunded', () => {
    expect(deductions([invoice, credit([])])).toEqual(['230.00', '0.00', '0.00', '-23.00', '0.00', '0.00']);
  });

  it('keeps 207.00 deducted when half of the credit note is refunded', () => {
    const list = deductions([invoice, credit([pay('r1', '2026-08-10', '61.50')])]);
    expect(round(sum(list), 2)).toBe('207.00');
    expect(list[3]).toBe('-23.00');
  });
});

describe('returned payment of a received invoice of a supplier under the cash scheme', () => {
  it('takes back the share of the money returned in the month it is returned', () => {
    const invoice = bill('I1', { lines: [line('1000.00')], payments: [pay('p1', '2026-04-15', '1230.00'), pay('p2', '2026-05-10', '-615.00')] });
    expect(deductions([invoice])).toEqual(['230.00', '-115.00', '0.00', '0.00', '0.00', '0.00']);
  });
});
