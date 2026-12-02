// The sign of a payment: stored in the sign of the payable, and a refund
// stored positive on a credit note by an older version still read as a
// refund by every reader of the payments.
import { describe, it, expect } from 'vitest';
import { signedPaymentAmount, paymentAmountOf, paymentState, amountDue, paidAmount } from './index.js';
import { makePayment } from './bank/apply.js';
import { registerRows } from '../exports/register.js';
import { eurAmounts, eurDue } from '../reports/amounts.js';
import { receivablesBook } from '../ledger/books.js';
import { entriesForPayment } from '../ledger/payment-entries.js';

const TOTALS = { payable: '-123.00', net: '-100.00', vat: '-23.00', gross: '-123.00', breakdown: [{ category: 'S', rate: '23', base: '-100.00', vat: '-23.00' }] };
const credit = (amounts) => ({
  id: 'cn', kind: 'CREDIT_NOTE', status: 'ISSUED', number: 'DB20260001', currency: 'EUR', issueDate: '2026-10-01', dueDate: '2026-10-15',
  buyer: { name: 'Beta a. s.' }, totals: TOTALS, lines: [{ kind: 'ITEM', name: 'Return', qty: '-1', unitPrice: '100', vatCategory: 'S', vatRate: '23' }],
  payments: amounts.map((amount, i) => ({ id: `p${i}`, date: '2026-10-10', amount, currency: 'EUR', method: 'TRANSFER', source: 'MANUAL' }))
});

describe('the sign of a payment', () => {
  it('stores the size of the amount in the sign of the payable', () => {
    expect(signedPaymentAmount(credit([]), '123')).toBe('-123.00');
    expect(signedPaymentAmount(credit([]), '-123')).toBe('-123.00');
    expect(signedPaymentAmount({ totals: { payable: '50.00' } }, '-20')).toBe('20.00');
    expect(makePayment(credit([]), { date: '2026-10-10', amount: '23' }).amount).toBe('-23.00');
  });

  it('reads a refund stored positive on a credit note as a refund', () => {
    const old = credit(['123.00']);
    expect(paymentAmountOf(old, old.payments[0])).toBe('-123.00');
    expect(paidAmount(old)).toBe('-123.00');
    expect(paymentState(old)).toBe('PAID');
    expect(amountDue(old)).toBe('0.00');
    // An old refund and a new one on the same credit note add up.
    const mixed = credit(['100.00', '-23.00']);
    expect(paymentState(mixed)).toBe('PAID');
    expect(amountDue(mixed)).toBe('0.00');
    expect(paymentState(credit(['23.00']))).toBe('PARTIAL');
  });

  it('keeps the stored amount on a document with a positive payable', () => {
    const doc = { totals: { payable: '50.00' } };
    expect(paymentAmountOf(doc, { amount: '-20' })).toBe('-20.00');
    expect(paymentAmountOf(doc, { amount: '20' })).toBe('20.00');
  });

  it('gives the same reading in the register, the reports and the book of receivables', () => {
    const old = credit(['123.00']);
    const [row] = registerRows([old]);
    expect(row).toMatchObject({ status: 'PAID', paid: '-123.00', open: '0.00' });
    expect(eurAmounts(old)).toMatchObject({ paid: '-123.00', due: '0.00' });
    expect(eurDue(credit(['100.00', '-23.00']))).toBe('0.00');
    expect(receivablesBook([old], '2026-10-31').rows).toEqual([]);
    // The cash principle ledger books it as money paid back.
    const entries = entriesForPayment(old, old.payments[0], { vatMode: 'PAYER' });
    expect(entries.map(e => [e.amount, e.vat])).toEqual([['-123.00', '-23.00']]);
  });
});
