// The running costs of a car also used otherwise in the cash books. The
// VAT return deducts only a part of their tax (222/2004 § 85n), the tax not
// deducted is no tax expense (595/2003 § 52zzzk) and of the price only the
// share of use is one (§ 19 ods. 2 písm. t)). So a payment of such a
// purchase keeps in the VAT column the tax the return deducts, in the column
// of its line the tax expense, and the rest among the expenses that do not
// influence the tax base (EXPENSE_NONTAX).
//
// The amounts are those of the return (tax/deduction.js, tax/car-cost.js).
// Only a purchase that kept how the car is used (inbox.carUsed), or whose
// lines were set by that answer, is split; any other is booked as it was.
import { add, sub, mul, div, round, cmp, sum, abs, neg, isZero, isNegative } from '../money/index.js';
import { lineAmounts, isItemLine } from '../vat/lines.js';
import { documentGroups } from '../tax/amounts.js';
import { applyDeduction, hasDeduction, lineFactor, costShareOf, receiptWithoutIcDph } from '../tax/deduction.js';
import { treatmentOf, CHARGED_DEDUCTIBLE } from '../tax/treatment.js';
import { CAR_USE_MARK } from '../tax/car-use.js';
import { carCostParts, plainCarCostParts } from '../tax/car-cost.js';
import { paymentAmountOf, payableOf } from '../payments/sign.js';

// What the rounding of a cash payment to 5 cents may leave between the payment and the price: such a payment pays the whole.
const CASH_ROUNDING = '0.02';

/** Whether a purchase is split by the use of the car: it kept the answer and one of its lines says its deduction. */
export function keepsCarUse(document) {
  const lines = (document?.lines || []).filter(isItemLine);
  return lines.some(hasDeduction) && Boolean(document.inbox?.carUsed || lines.some(l => l.vatDeduction?.by === CAR_USE_MARK));
}

// The same purchase with positive amounts: a credit note may carry either sign, the parts are taken from its size.
function sized(document, totals) {
  const breakdown = documentGroups(document);
  const net = sum(breakdown.map(g => g.base));
  const amounts = { net: round(net, 2), gross: round(add(net, sum(breakdown.map(g => g.vat))), 2) };
  if (!isNegative(totals.gross)) return { ...document, totals: { ...amounts, breakdown } };
  const turn = (v) => (isZero(v) ? v : round(neg(v), 2));
  return {
    ...document,
    lines: document.lines.map(l => (isItemLine(l) ? { ...l, qty: neg(l.qty) } : l)),
    totals: { net: turn(amounts.net), gross: turn(amounts.gross), breakdown: breakdown.map(g => ({ ...g, base: turn(g.base), vat: turn(g.vat) })) }
  };
}

// The tax the return deducts on the purchase, in euros.
function deductedVat(document, toEur) {
  const partner = document.seller || {};
  if (receiptWithoutIcDph(document, { partner })) return '0.00';
  const date = document.taxDate || document.issueDate;
  return round(sum(documentGroups(document).filter(g => CHARGED_DEDUCTIBLE.includes(treatmentOf(g, 'IN', partner))).map((group) => {
    const vat = toEur(group.vat);
    return applyDeduction(document, group, vat, date)?.deductible ?? vat;
  })), 2);
}

// How much of one line is not deducted and is no cost, before rounding: it only says which category bears the parts of the document.
function lineWeights(line, date, payer) {
  if (!hasDeduction(line)) return { left: '0', notCost: '0' };
  const a = lineAmounts(line);
  const price = add(a.net, a.vat);
  const other = sub('1', costShareOf(line));
  if (!payer) return { left: '0', notCost: line.vatDeduction.vehicle ? mul(price, other) : '0' };
  const { factor, limited } = lineFactor(line, date);
  const left = mul(a.vat, sub('1', factor));
  return { left, notCost: limited ? add(mul(a.net, other), left) : mul(price, sub('1', factor)) };
}

/**
 * The parts of a purchase for a car by the categories of its lines, in euros and without a sign.
 * @param {object} document
 * @param {{payer: boolean, totals: object, categories: string[], categoryOf: (line: object) => string, vatOf: (category: string) => string,
 *   allocate: (total: string, weights: string[]) => string[], toEur: (amount: string) => string}} books
 *   vatOf: the tax of the lines of a category
 * @returns {{vat: string[]|null, notCost: string[]}|null} vat: the tax deducted by category (null for a unit that is no VAT payer);
 *   notCost: what of the price is no tax expense; null when the purchase is not split
 */
export function carShares(document, { payer, totals, categories, categoryOf, vatOf, allocate, toEur }) {
  if (!keepsCarUse(document)) return null;
  const doc = sized(document, totals);
  const date = doc.taxDate || doc.issueDate;
  const lines = doc.lines.filter(isItemLine).map(line => ({ category: categoryOf(line), ...lineWeights(line, date, payer) }));
  const weights = (field) => categories.map(c => round(sum(lines.filter(l => l.category === c).map(l => l[field])), 6));
  const { gross } = doc.totals;
  if (!payer) return { vat: null, notCost: allocate(toEur(plainCarCostParts(doc, gross)?.notCost ?? '0.00'), weights('notCost')) };
  const deducted = deductedVat(doc, toEur);
  const own = doc.currency && doc.currency !== 'EUR' ? round(mul(deducted, doc.fxRate), 2) : deducted;
  const notCost = allocate(toEur(carCostParts(doc, { amount: gross, deductibleVat: own })?.notCost ?? '0.00'), weights('notCost'));
  const charged = allocate(toEur(sum(doc.totals.breakdown.map(g => g.vat))), categories.map(vatOf));
  const left = sub(sum(charged), deducted);
  // The tax not deducted stays with the lines it belongs to, so a line that is no car keeps its tax to the cent.
  const byLine = weights('left');
  const bearers = isZero(deducted) || byLine.every(isZero) ? charged : byLine;
  const parts = allocate(left, bearers);
  return { vat: charged.map((v, i) => round(sub(v, parts[i]), 2)), notCost };
}

/**
 * The part of an amount of the document that one payment pays. It is taken
 * cumulatively (paid with this payment less paid before it), so the payments
 * of a document paid in full add up to its amounts to the cent.
 * @param {object} document
 * @param {object} payment
 * @param {string} prepaid  an advance taken out of the payable amount
 * @param {boolean} negative  the books take the payment as money back (a credit note)
 * @returns {(value: string) => string}
 */
export function paidPart(document, payment, prepaid, negative) {
  const payable = payableOf(document);
  const whole = add(payable, prepaid || '0');
  if (isZero(whole)) return () => '0.00';
  const counted = (p) => paymentAmountOf(document, p, payable);
  // A credit note entered with positive amounts keeps its refunds positive; the books take them negative.
  const size = isNegative(counted(payment)) === negative ? abs(whole) : neg(abs(whole));
  const order = (p) => `${p.date || ''}|${p.id}`;
  const before = sum((document.payments || []).filter(p => p && !p.deleted && p.id !== payment.id && order(p) < order(payment)).map(counted));
  const reached = (paid) => (cmp(abs(sub(abs(paid), abs(whole))), CASH_ROUNDING) <= 0 ? abs(whole) : abs(paid));
  const upTo = (value, paid) => round(div(mul(value, isNegative(paid) ? neg(reached(paid)) : reached(paid)), size, 10), 2);
  return (value) => round(sub(upTo(value, add(before, counted(payment))), upTo(value, before)), 2);
}
