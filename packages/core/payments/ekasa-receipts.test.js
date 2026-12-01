// A receipt from VRP2 for the cash payment of an own invoice: its ID and
// OKP come from the PDF, the amount and time from the receipt check, and
// it finds the payment it confirms.
import { describe, it, expect } from 'vitest';
import { receiptIdentity, isOwnReceipt, paymentsForReceipt, paymentForReceipt, withEkasaReceipt, receiptMismatch } from './ekasa-receipts.js';

const company = { ico: '57098581', dic: '2122566292' };
const receipt = {
  receiptId: 'V-11A319BD652C4E16A319BD652C1E1658', okp: '0534b95b-f385387c-fcdb650d-22d20461-4c38ea89',
  issuedAt: '2026-11-03T13:29:13.000Z', seller: { name: 'White Eagles & Co. s. r. o.', ico: '57098581', dic: '2122566292' }, totals: { total: '400' }
};
const pay = (id, amount, date, method = 'CASH', extra = {}) => ({ id, date, amount, currency: 'EUR', method, source: 'CASH', ...extra });
const invoice = (id, number, payments, extra = {}) => ({ id, kind: 'INVOICE', number, status: 'PAID', currency: 'EUR', payments, ...extra });

describe('own eKasa receipts', () => {
  it('reads the receipt ID from the QR code and the OKP from the text, even around garbled text', () => {
    const text = '5 !+9/6$9*C * E C\nID dokladu: V-11A319BD652C4E16A319BD652C1E1658158DC#$68&!79,\nOKP: 0534b95b-f385387c-fcdb650d-22d20461-4c38ea89   &,,';
    expect(receiptIdentity({ qr: ['V-11A319BD652C4E16A319BD652C1E1658'], text })).toEqual({ receiptId: receipt.receiptId, okp: receipt.okp });
    expect(receiptIdentity({ qr: [], text })).toEqual({ receiptId: receipt.receiptId, okp: receipt.okp });
    expect(receiptIdentity({ qr: ['https://example.org'], text: 'Faktúra 2026' })).toBeNull();
  });

  it('knows a receipt of the company itself', () => {
    expect(isOwnReceipt(receipt, company)).toBe(true);
    expect(isOwnReceipt({ seller: { ico: '36987123', dic: '2055667702' } }, company)).toBe(false);
  });

  it('finds the cash payment of the invoice for the same amount on the receipt day', () => {
    const docs = [
      invoice('a', '20260044', [pay('p1', '400.00', '2026-11-03')]),
      invoice('b', '20260045', [pay('p2', '400.00', '2026-11-20')]),
      invoice('c', '20260046', [pay('p3', '399.00', '2026-11-03')]),
      invoice('d', '20260047', [pay('p4', '400.00', '2026-11-03', 'TRANSFER')]),
      invoice('e', '20260048', [pay('p5', '400.00', '2026-11-03')], { status: 'CANCELLED' })
    ];
    expect(paymentsForReceipt(receipt, docs).map(c => c.payment.id)).toEqual(['p1']);
    const hit = paymentForReceipt(receipt, docs);
    expect(hit).toMatchObject({ doc: { number: '20260044' }, payment: { id: 'p1' }, days: 0 });
    const linked = withEkasaReceipt(hit.doc, 'p1', receipt);
    expect(linked.payments[0]).toMatchObject({ ekasaReceiptId: receipt.receiptId, ekasaOkp: receipt.okp });
  });

  it('leaves the choice to the user when two payments fit the same day, but not one already carrying the receipt', () => {
    const two = [invoice('a', '1', [pay('p1', '400.00', '2026-11-03')]), invoice('b', '2', [pay('p2', '400.00', '2026-11-03')])];
    expect(paymentsForReceipt(receipt, two)).toHaveLength(2);
    expect(paymentForReceipt(receipt, two)).toBeNull();
    const carried = [two[0], invoice('b', '2', [pay('p2', '400.00', '2026-11-03', 'CASH', { ekasaReceiptId: receipt.receiptId })])];
    expect(paymentForReceipt(receipt, carried).payment.id).toBe('p2');
    const other = [invoice('a', '1', [pay('p1', '400.00', '2026-11-03', 'CASH', { ekasaReceiptId: 'V-00000000000000000000000000000000' })])];
    expect(paymentsForReceipt(receipt, other)).toEqual([]);
  });

  it('prefers the payment on the receipt day over one a few days off', () => {
    const docs = [invoice('a', '1', [pay('p1', '400.00', '2026-11-01')]), invoice('b', '2', [pay('p2', '400.00', '2026-11-03')])];
    expect(paymentForReceipt(receipt, docs).payment.id).toBe('p2');
  });

  it('names what does not fit a payment chosen by hand', () => {
    expect(receiptMismatch(receipt, pay('p', '400.00', '2026-11-03'))).toEqual([]);
    expect(receiptMismatch(receipt, pay('p', '350.00', '2026-12-20'))).toEqual(['EKASA_RECEIPT_AMOUNT', 'EKASA_RECEIPT_DATE']);
    expect(receiptMismatch({ receiptId: receipt.receiptId }, pay('p', '1.00', '2026-12-20'))).toEqual([]);
  });
});
