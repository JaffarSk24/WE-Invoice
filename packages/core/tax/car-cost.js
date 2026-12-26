// The parts of the price of a purchase for a car also used otherwise, from
// the shares on its lines (line.vatDeduction, deduction.js):
//
//   notCost   what is no tax expense: the share of other use (595/2003
//             § 19 ods. 2 písm. t)) and the tax the return does not deduct,
//             which is no tax expense whatever the share is (§ 52zzzk)
//   cost      the rest of the price without the deducted tax
//
// The running costs of a car are halved with their tax first (halvedCars),
// so at a share of 50 % the cost is their half less the tax deducted; at
// another share it is that share of the price without tax. The parts give
// the document to the cent, the odd cent of a share goes to the cost. A
// credit note gives the same parts with the signs of its amounts, whichever
// sign it was entered with.
import { add, sub, mul, round, cmp, sum, abs, neg, isZero, isNegative } from '../money/index.js';
import { lineAmounts, isItemLine } from '../vat/lines.js';
import { lineFactor, hasDeduction, halvedCars, costShareOf } from './deduction.js';

// What the rounding of the rows of a document may differ by from the sum of its lines.
const ROUNDING = '0.02';

const against = (a, b) => typeof a === 'string' && typeof b === 'string' && !isZero(a) && !isZero(b) && isNegative(a) !== isNegative(b);
const turn = (v) => (isZero(v) ? v : round(neg(v), 2));
// A part must not run against the document it is a part of.
const runsAgainst = (part, amount) => against(part, amount) || (isZero(amount) && isNegative(part));

// The parts by the amounts as the document was entered, given back with the signs asked for (a credit note entered with positive amounts).
function inOwnSigns(doc, amounts, parts) {
  if (!against(doc.totals?.gross, amounts.amount)) return parts(amounts);
  const found = parts(Object.fromEntries(Object.entries(amounts).map(([k, v]) => [k, turn(v)])));
  return found && { cost: turn(found.cost), notCost: turn(found.notCost) };
}

function result(cost, notCost, amount) {
  return isZero(notCost) || runsAgainst(cost, amount) || runsAgainst(notCost, amount) ? null : { cost, notCost };
}

// What of the net price of car lines is not for the business; the cents the totals of the document hold beside its lines go with the last one.
function otherUse(car, alone, gap) {
  const net = round(sum([...car.map(c => c.net), alone ? gap : '0']), 2);
  const own = sum(car.map(c => mul(c.net, c.share)));
  return sub(net, round(alone ? add(own, mul(gap, car.at(-1).share)) : own, 2));
}

/**
 * The parts of a VAT payer's purchase.
 * @param {object} doc
 * @param {{amount: string, deductibleVat: string}} totals  amount: the price with tax; deductibleVat: the tax of the return
 * @returns {{cost: string, notCost: string}|null} null when nothing of the price is held back, or a share cannot be read
 */
export function carCostParts(doc, { amount, deductibleVat }) {
  return inOwnSigns(doc, { amount, deductibleVat }, own => payerParts(doc, own));
}

function payerParts(doc, { amount, deductibleVat }) {
  const date = doc.taxDate || doc.issueDate;
  const lines = (doc.lines || []).filter(isItemLine);
  if (!lines.some(hasDeduction)) return null;
  const halved = halvedCars(doc, date);
  const car = [];
  let shareOnly = '0';
  for (const line of lines.filter(hasDeduction)) {
    const { factor, limited, codes } = lineFactor(line, date);
    if (codes.includes('DEDUCTION_SHARE_INVALID')) return null;
    if (halved.lines.has(line)) continue;
    const a = lineAmounts(line);
    if (limited) car.push({ net: a.net, vat: mul(a.vat, sub('1', factor)), share: costShareOf(line) });
    else shareOnly = add(shareOnly, mul(sub('1', factor), add(a.net, a.vat)));
  }
  let notCost = round(shareOnly, 2);
  if (car.length || halved.lines.size) {
    // The totals of the document hold its cents; the amounts of the lines are only rounded parts of them.
    const t = doc.totals || {};
    const trusted = typeof t.net === 'string' && typeof t.gross === 'string' && cmp(t.gross, amount) === 0;
    const gap = trusted ? sub(t.net, sum(lines.map(l => lineAmounts(l).net))) : '0';
    const net = add(halved.privateNet, car.length ? otherUse(car, car.length === lines.length, gap) : '0');
    const left = round(add(halved.vat, sum(car.map(c => c.vat))), 2);
    const exact = trusted ? sub(sub(amount, deductibleVat), t.net) : left;
    const undeducted = cmp(abs(sub(exact, left)), ROUNDING) <= 0 ? exact : left;
    notCost = round(sum([notCost, net, undeducted]), 2);
  }
  return result(round(sub(sub(amount, deductibleVat), notCost), 2), notCost, amount);
}

/**
 * The parts of a purchase of a unit that is no VAT payer: the tax is part of its price, so only the share of the cost splits it.
 * @param {object} doc
 * @param {string} amount
 * @returns {{cost: string, notCost: string}|null}
 */
export function plainCarCostParts(doc, amount) {
  return inOwnSigns(doc, { amount }, own => plainParts(doc, own.amount));
}

function plainParts(doc, amount) {
  const lines = (doc.lines || []).filter(isItemLine);
  const price = (line) => { const a = lineAmounts(line); return add(a.total, a.grossDiff || '0'); };
  const car = lines.filter(l => l.vatDeduction?.vehicle && cmp(costShareOf(l), '1') < 0).map(l => ({ net: price(l), share: costShareOf(l) }));
  if (!car.length) return null;
  const notCost = round(otherUse(car, car.length === lines.length, sub(amount, sum(lines.map(price)))), 2);
  return result(round(sub(amount, notCost), 2), notCost, amount);
}
