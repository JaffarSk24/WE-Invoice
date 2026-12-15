// Matching a payment of a supplier whose own VS is the customer number: the VS of the payment is the document number, and a payment never pairs
// with a document issued after it while another one fits. Invented data.
import { describe, it, expect } from 'vitest';
import { matchBankTx, matchStatement } from './index.js';

const ALFA = { iban: 'SK9709000000001234567891' };
let n = 0;
function doc(fields = {}) {
  n += 1;
  const payable = fields.payable ?? '100.00';
  return {
    id: fields.id || `d${n}`, kind: 'INVOICE', status: 'ISSUED', currency: 'EUR', number: `FA2026${String(n).padStart(4, '0')}`,
    vs: `2026${String(n).padStart(4, '0')}`, issueDate: '2026-09-01', dueDate: '2026-09-15', contactId: null,
    buyer: { name: 'Nobody' }, lines: [], payments: [], totals: { net: payable, vat: '0', gross: payable, payable }, ...fields
  };
}
const tx = (fields) => ({ id: 'tx1', date: '2026-10-05', currency: 'EUR', amount: '100.00', vs: null, counterpartyIban: null, counterpartyName: null, message: null, ref: null, ...fields });

describe('a supplier whose VS is the customer number and two equal payments', () => {
  // The supplier writes its customer number as the VS of every invoice and asks for the invoice number in the payment. Invented data.
  const SUPPLIER = { id: 'c-tel', name: 'Telco Example a.s.', iban: ALFA.iban };
  const received = (id, number, issueDate) => doc({
    id, kind: 'RECEIVED_INVOICE', number, vs: '55500111', issueDate, dueDate: issueDate, contactId: SUPPLIER.id,
    seller: { name: SUPPLIER.name }, buyer: { name: 'Me' }, payable: '3.00'
  });
  const pay = (id, date, vs) => tx({ id, date, vs, amount: '-3.00', counterpartyIban: SUPPLIER.iban, counterpartyName: SUPPLIER.name });

  it('pairs each payment with the invoice whose number is its VS', () => {
    const feb = received('inv-feb', '7100000001', '2026-02-05');
    const mar = received('inv-mar', '7100000002', '2026-03-05');
    const [first] = matchBankTx(pay('t-feb', '2026-02-20', '7100000001'), [mar, feb], [SUPPLIER]);
    expect(first).toMatchObject({ docId: 'inv-feb', confidence: 100, reason: 'VS_AMOUNT' });
    const [second] = matchBankTx(pay('t-mar', '2026-03-20', '7100000002'), [mar, feb], [SUPPLIER]);
    expect(second).toMatchObject({ docId: 'inv-mar', confidence: 100, reason: 'VS_AMOUNT' });
  });

  it('never proposes an invoice issued after the payment while another one fits', () => {
    const feb = received('inv-feb', '7100000001', '2026-02-05');
    const mar = received('inv-mar', '7100000002', '2026-03-05');
    const proposals = matchBankTx(pay('t-feb', '2026-02-20', null), [mar, feb], [SUPPLIER]);
    expect(proposals.map(p => p.docId)).toEqual(['inv-feb']);
    const results = matchStatement([pay('t-mar', '2026-03-20', null), pay('t-feb', '2026-02-20', null)], [mar, feb], [SUPPLIER]);
    expect(results.map(r => r.preselected?.docId)).toEqual(['inv-mar', 'inv-feb']);
  });

  it('keeps a later invoice named by the VS and the amount before an earlier one of the same amount', () => {
    // Money paid ahead by the VS of the invoice to come (or a card payment in a shop that invoices when it ships). Invented data.
    const shop = { id: 'c-shop', name: 'Shop Example s.r.o.', iban: ALFA.iban };
    const own = (id, vs, issueDate) => doc({
      id, kind: 'RECEIVED_INVOICE', number: `SH${vs}`, vs, issueDate, dueDate: issueDate, contactId: shop.id,
      seller: { name: shop.name }, buyer: { name: 'Me' }, payable: '35.17'
    });
    const later = own('inv-later', '7001', '2026-11-19');
    const earlier = own('inv-earlier', '6990', '2026-10-01');
    const payment = tx({ id: 't-shop', date: '2026-11-16', vs: '7001', amount: '-35.17', counterpartyIban: shop.iban, counterpartyName: shop.name });
    const proposals = matchBankTx(payment, [earlier, later], [shop]);
    expect(proposals[0]).toMatchObject({ docId: 'inv-later', confidence: 100, reason: 'VS_AMOUNT' });
    const [result] = matchStatement([payment], [earlier, later], [shop]);
    expect(result.preselected?.docId).toBe('inv-later');
  });

  it('keeps a later invoice when it is the only one', () => {
    const mar = received('inv-mar', '7100000002', '2026-03-05');
    expect(matchBankTx(pay('t-feb', '2026-02-20', null), [mar], [SUPPLIER])[0]).toMatchObject({ docId: 'inv-mar' });
  });

  it('confirms each payment recorded by hand on the invoice its VS names, even when the dates of the two were typed crosswise', () => {
    // Both invoices were marked paid by hand before the statement came, with the payment dates swapped; the statement then
    // tied each line to the payment of the same amount and date, the February line to the March invoice. Invented data.
    const paidByHand = (id, number, issueDate, paymentId, date) => ({
      ...received(id, number, issueDate), status: 'PAID',
      payments: [{ id: paymentId, date, amount: '3.00', currency: 'EUR', method: 'ONLINE', source: 'MANUAL', bankTxId: null }]
    });
    const feb = paidByHand('inv-feb', '7100000001', '2026-02-05', 'p-on-feb', '2026-03-20');
    const mar = paidByHand('inv-mar', '7100000002', '2026-03-05', 'p-on-mar', '2026-02-20');
    const results = matchStatement([pay('t-feb', '2026-02-20', '7100000001'), pay('t-mar', '2026-03-20', '7100000002')], [mar, feb], [SUPPLIER]);
    expect(results.map(r => r.preselected?.docId)).toEqual(['inv-feb', 'inv-mar']);
    expect(results.map(r => r.preselected?.allocations[0].paymentId)).toEqual(['p-on-feb', 'p-on-mar']);
  });

  it('reads no symbol from a number with letters', () => {
    const d = received('inv-x', 'FV-2026-7', '2026-02-05');
    expect(matchBankTx(pay('t1', '2026-02-20', '20267'), [d])[0]?.reason).not.toBe('VS_AMOUNT');
  });
});
