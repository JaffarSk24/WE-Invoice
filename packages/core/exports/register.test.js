// The register of the accountant package against what was paid: the form
// of payment stated on an invoice next to how its recorded payments
// actually came in, the state after the payments when the stored status
// was left behind, and a cash rounding kept as its own amount instead of
// turning into one cent still to pay. The documents are invented.
import { describe, it, expect } from 'vitest';
import { registerRows, REGISTER_COLUMNS } from './register.js';
import { documentTotals, openAmount } from './period.js';
import { computeTotals } from '../vat/index.js';

const line = (unitPrice, vatRate = '23') => ({ id: `l-${unitPrice}`, kind: 'ITEM', name: 'Konzultacia', qty: '1', unitPrice, priceType: 'NET', vatRate, vatCategory: 'S' });
const pay = (amount, method, id = `p-${method}`) => ({ id, date: '2026-10-05', amount, currency: 'EUR', method, source: method === 'CASH' ? 'CASH' : 'MANUAL' });

function invoice(fields = {}, { cashRounding = false } = {}) {
  const doc = {
    id: 'inv-1', kind: 'INVOICE', status: 'ISSUED', number: 'FA20260042', currency: 'EUR', issueDate: '2026-10-05', taxDate: '2026-10-05', dueDate: '2026-10-19',
    paymentMethod: 'TRANSFER', buyer: { name: 'Vymysleny odberatel s.r.o.' }, lines: [line('100.00')], payments: [], ...fields
  };
  // As issueDocument stores them: the cash rounding lives in totals.rounding, not in document.rounding.
  return { ...doc, totals: computeTotals(doc, { cashRounding }) };
}

const labels = {
  status: { ISSUED: 'Vystavena', PAID: 'Uhradena', PARTIALLY_PAID: 'Ciastocne uhradena', CANCELLED: 'Stornovana' },
  payment: { TRANSFER: 'Prevodom', CASH: 'V hotovosti', CARD: 'Kartou' }
};

describe('register: form of payment', () => {
  it('keeps the method stated on the invoice and shows how it was actually paid', () => {
    const doc = invoice({ payments: [pay('123.00', 'CASH')] });
    const [row] = registerRows([doc], labels);
    expect(row.paymentMethod).toBe('Prevodom');
    expect(row.paidBy).toBe('V hotovosti');
    expect(REGISTER_COLUMNS.indexOf('paidBy')).toBe(REGISTER_COLUMNS.indexOf('paymentMethod') + 1);
  });

  it('names every means once, in the order paid, and nothing for an unpaid invoice', () => {
    const doc = invoice({ payments: [pay('50.00', 'CASH', 'a'), pay('23.00', 'TRANSFER', 'b'), pay('50.00', 'CASH', 'c')] });
    expect(registerRows([doc], labels)[0].paidBy).toBe('V hotovosti, Prevodom');
    expect(registerRows([invoice()], labels)[0].paidBy).toBe('');
    expect(registerRows([doc])[0].paidBy).toBe('CASH, TRANSFER');
  });
});

describe('register: state after the payments', () => {
  it('lists an invoice paid in full in cash on its issue day as paid, though its stored status says issued', () => {
    const doc = invoice({ paymentMethod: 'CASH', payments: [pay('123.00', 'CASH')] });
    expect(doc.status).toBe('ISSUED');
    const [row] = registerRows([doc], labels);
    expect(row).toMatchObject({ status: 'Uhradena', paid: '123.00', open: '0.00' });
  });

  it('follows the payments both ways and keeps a cancelled invoice cancelled', () => {
    expect(registerRows([invoice({ payments: [pay('23.00', 'CASH')] })], labels)[0].status).toBe('Ciastocne uhradena');
    expect(registerRows([invoice({ status: 'PAID' })], labels)[0].status).toBe('Vystavena');
    expect(registerRows([invoice({ status: 'CANCELLED', payments: [pay('123.00', 'CASH')] })], labels)[0].status).toBe('Stornovana');
  });
});

describe('register: settled advances', () => {
  it('counts a paid advance the invoice settles in the state, the paid and open amounts and how it was paid', () => {
    const received = invoice({ id: 'ri-1', kind: 'RECEIVED_INVOICE', status: 'PROCESSED', links: [{ kind: 'ADVANCE_PAID', docId: 'pf-1', amount: '123.00' }] });
    const [row] = registerRows([received], { ...labels, status: { ...labels.status, PROCESSED: 'Spracovana' }, payment: { ...labels.payment, ADVANCE: 'Zalohou' } });
    expect(row).toMatchObject({ status: 'Uhradena', paid: '123.00', open: '0.00', paidBy: 'Zalohou' });
    const part = { ...received, links: [{ kind: 'ADVANCE_PAID', docId: 'pf-1', amount: '100.00' }], payments: [pay('23.00', 'TRANSFER')] };
    expect(registerRows([part], labels)[0]).toMatchObject({ status: 'Uhradena', paid: '123.00', open: '0.00', paidBy: 'Prevodom, ADVANCE' });
  });
});

describe('register: credit notes', () => {
  it('lists a credit note without a refund as issued and one refunded in full as paid', () => {
    const credit = invoice({ id: 'cn-1', kind: 'CREDIT_NOTE', number: 'DOB20260003', lines: [{ ...line('100.00'), qty: '-1' }] });
    expect(credit.totals.payable).toBe('-123.00');
    expect(registerRows([credit], labels)[0]).toMatchObject({ status: 'Vystavena', paid: '0.00', open: '-123.00' });
    expect(registerRows([{ ...credit, payments: [pay('-123.00', 'TRANSFER')] }], labels)[0]).toMatchObject({ status: 'Uhradena', open: '0.00' });
  });

  it('lists a credit note with a cash rounding and no refund as issued', () => {
    const credit = invoice({ id: 'cn-2', kind: 'CREDIT_NOTE', paymentMethod: 'CASH', lines: [{ ...line('10.01'), qty: '-1' }] }, { cashRounding: true });
    expect(credit.totals).toMatchObject({ gross: '-12.31', payable: '-12.30' });
    expect(registerRows([credit], labels)[0].status).toBe('Vystavena');
  });
});

describe('register: cash rounding', () => {
  it('keeps the total of the invoice and shows the rounding apart, with nothing left to pay', () => {
    const doc = invoice({ paymentMethod: 'CASH', lines: [line('10.01')] }, { cashRounding: true });
    expect(doc.totals).toMatchObject({ gross: '12.31', rounding: '-0.01', payable: '12.30' });
    const paid = { ...doc, payments: [pay('12.30', 'CASH')] };
    const [row] = registerRows([paid], labels);
    expect(row).toMatchObject({ gross: '12.31', rounding: '-0.01', payable: '12.30', paid: '12.30', open: '0.00', status: 'Uhradena' });
    expect(documentTotals(paid)).toMatchObject({ gross: '12.31', rounding: '-0.01', payable: '12.30' });
    expect(openAmount(paid)).toBe('0.00');
  });

  it('a rounding typed on the document still wins, and a document without one has none', () => {
    const typed = invoice({ rounding: '0.02', lines: [line('10.01')] });
    expect(registerRows([typed])[0]).toMatchObject({ gross: '12.31', rounding: '0.02', payable: '12.33' });
    expect(registerRows([invoice()])[0]).toMatchObject({ gross: '123.00', rounding: '0.00', payable: '123.00' });
  });
});
