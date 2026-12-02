// The sign of a payment. A payment carries the sign of the payable amount
// of its document: a credit note has a negative payable, so its refund is
// negative too and lowers what is due the same way an invoice payment
// does. Every path that records a payment (the card of a document, mark
// paid in bulk, the payments screen with its cash voucher, a received
// document, a bank match, an offset) stores the amount through
// signedPaymentAmount, whatever sign the user typed.
//
// Every reader of a stored payment goes through paymentAmountOf. Before
// this rule the card of a document and the payment of a received document
// stored a refund as typed, positive, so such old payments exist in data
// files. No path ever stored a payment against the sign of a negative
// payable on purpose, so on a document with a negative payable every
// payment counts as a refund whatever its stored sign; on any other
// document the stored amount counts as it is.
import { abs, neg, round, isNegative, isZero } from '../money/index.js';
import { computeTotals } from '../vat/index.js';

/** Payable total of a document: stored totals, else computed. */
export function payableOf(document) {
  const payable = document.totals?.payable ?? computeTotals(document).payable;
  return round(payable, 2);
}

const negative = (value) => (isZero(value) ? value : round(neg(value), 2));

/**
 * The amount to store for a payment of `amount` on a document: its size,
 * negative when the document's payable is negative.
 * @param {object} document
 * @param {string} amount  as typed or as the bank gave it, either sign
 * @param {string} [payable]  payableOf(document), when the caller has it
 */
export function signedPaymentAmount(document, amount, payable = payableOf(document)) {
  const value = round(abs(amount), 2);
  return isNegative(payable) ? negative(value) : value;
}

/**
 * What a stored payment counts on its document, in the document currency.
 * @param {object} document
 * @param {{amount: string}} payment
 * @param {string} [payable]  payableOf(document), when the caller has it
 */
export function paymentAmountOf(document, payment, payable = payableOf(document)) {
  const amount = round(payment.amount || '0', 2);
  return isNegative(payable) && !isNegative(amount) ? negative(amount) : amount;
}
