// The part of the VAT of a purchase line that may be deducted (zákon
// 222/2004): the 50 % limit for passenger cars (§ 85n, in force from 2026
// to 2028-06-30) and the ratio of partly business use (§ 49 ods. 5). The
// values and the paragraphs are data (deduction-rules.json); this file only
// applies them.
//
// A line says what its goods or services are used for in
//   line.vatDeduction = {
//     vehicle?: { category: 'M1'|'L1e'|'L3e'|other, kind?: 'PURCHASE'|'LEASE'|'RUNNING'|'SHORT_TERM_LEASE',
//                 use?: 'MIXED'|'EXCLUSIVE_BUSINESS'|'TAXI'|'RENTAL'|'DRIVING_SCHOOL'|'DEMO', records?: boolean },
//     businessShare?: "70"    percent of the use for the business (§ 49 ods. 5); with a vehicle of kind RUNNING under the
//                             50 % limit the share of its cost that is a tax expense, the tax itself stays at half
//   }
// The running costs of a car also used otherwise are halved with their tax,
// and the tax is taken out of the half (halvedCar), so the cents are those of
// a book that halves the receipt first.
import { add, sub, mul, div, round, cmp, sum, abs, neg, isZero, isNegative } from '../money/index.js';
import { validOn } from '../legislation/index.js';
import { lineAmounts, isItemLine } from '../vat/lines.js';
import { problem } from './problems.js';
import { documentGroups } from './amounts.js';
import RULES from './deduction-rules.json' with { type: 'json' };

const PERCENT = /^\d{1,3}([.,]\d{1,4})?$/;
const num = (v) => String(v).trim().replace(',', '.');

/**
 * Whether the seller of a receipt came from the answer of eKasa: the draft
 * carries the receipt's id or OKP and its seller fields name eKasa as their
 * source (inbox.sources, imports/inbox/draft.js). eKasa gives the seller's
 * IČ DPH whenever the seller has one, so its absence there is a fact; a
 * receipt typed by hand or read from a picture only says nothing about it.
 */
export function sellerFromEkasa(document) {
  const inbox = document && document.inbox;
  if (!inbox || !(inbox.receiptId || inbox.okp)) return false;
  const sources = inbox.sources || {};
  return ['supplierName', 'ico', 'dic', 'icDph'].some(k => sources[k] === 'ekasa');
}

/**
 * A receipt (simplified invoice) whose seller, as eKasa gave it, has no IČ
 * DPH: no input VAT is deducted on it (§ 49 ods. 1 with § 71 ods. 1 písm. b)
 * and § 74 ods. 3: a simplified invoice must carry the supplier's IČ DPH).
 * A receipt entered by hand or read by OCR keeps its deduction.
 * @param {object} document
 * @param {{partner?: {icDph?: string|null}}} base  the record fields of the document
 */
export const receiptWithoutIcDph = (document, base) => Boolean(document && document.kind === 'EXPENSE_RECEIPT' && sellerFromEkasa(document)
  && !(base && base.partner && base.partner.icDph));

/** True when a line says anything about its deduction. */
export const hasDeduction = (line) => !!line && !!line.vatDeduction && typeof line.vatDeduction === 'object';

/**
 * Factor of one line (a decimal text between 0 and 1) with the problems it raises.
 * @param {object} line
 * @param {string} date  day of acquisition (the tax point), for the validity of the rules
 * @returns {{factor: string, limited: boolean, codes: string[]}}  limited: the 50 % limit of a car holds
 */
export function lineFactor(line, date) {
  const d = hasDeduction(line) ? line.vatDeduction : {};
  const codes = [];
  let factor = '1';
  let limited = false;
  const v = d.vehicle;
  if (v && typeof v === 'object') {
    const rule = RULES.vehicleLimit.find(r => validOn(r, date) && r.categories.includes(String(v.category || '').toUpperCase()));
    const kind = v.kind || 'PURCHASE';
    if (rule && kind !== 'SHORT_TERM_LEASE' && rule.kinds[kind]) {
      const use = v.use || 'MIXED';
      const exempt = !!rule.exceptUse[use] && (!rule.exemptNeedsRecords.includes(use) || v.records === true);
      if (use === 'EXCLUSIVE_BUSINESS' && v.records !== true) codes.push('DEDUCTION_VEHICLE_RECORDS_MISSING');
      if (!exempt) { factor = div(rule.share, '100', 4); limited = true; }
    }
  }
  if (d.businessShare !== undefined && d.businessShare !== null && d.businessShare !== '') {
    if (!PERCENT.test(String(d.businessShare).trim()) || cmp(num(d.businessShare), '100') > 0) codes.push('DEDUCTION_SHARE_INVALID');
    // On the running costs of a car the share is the share of the cost (595/2003 § 19 ods. 2 písm. t)), the books use it.
    else if (limited) { if ((v.kind || 'PURCHASE') !== 'RUNNING') codes.push('DEDUCTION_RATIO_IGNORED'); }
    else factor = div(num(d.businessShare), '100', 6);
  }
  return { factor, limited, codes };
}

const sameRate = (a, b) => (a === null || a === undefined || a === '' ? b === null || b === undefined || b === '' : !(b === null || b === undefined || b === '') && cmp(a, b) === 0);

const linesOfGroup = (document, group) => (document.lines || []).filter(isItemLine).map(l => ({ line: l, amounts: lineAmounts(l) }))
  .filter(x => x.amounts.category === group.category && sameRate(x.amounts.rate, group.rate));

// A running cost of a car also used otherwise, on a purchase that kept how the car is used or whose line says so (tax/car-use.js). A document
// entered before the program kept it is deducted as it was, so no period already filed moves by a cent.
function halves(document, line, date) {
  const v = hasDeduction(line) ? line.vatDeduction.vehicle : null;
  if (!v || v.kind !== 'RUNNING' || (v.use || 'MIXED') !== 'MIXED') return false;
  return Boolean(document.inbox?.carUsed || line.vatDeduction.by === 'CAR_USE') && lineFactor(line, date).limited;
}

/**
 * The running costs of a car in one VAT group of a purchase, halved before the tax is taken out: half of the price with tax, rounded down to
 * the cent, is no cost at all, the tax deducted is the one in the other half, and what is left of that half is the cost at a share of 50 %.
 * The group's own cents are used when all its lines are of the car. Signs follow the group (a credit note).
 * @param {object} document
 * @param {{category: string, rate: string, base: string, vat: string}} group
 * @param {string} date
 * @returns {{lines: object[], whole: boolean, net: string, vat: string, half: string, deductible: string}|null} null when no line is halved
 */
export function halvedCar(document, group, date) {
  if ((document.currency || 'EUR') !== 'EUR' || !group.rate || group.vat === undefined || isZero(group.vat)) return null;
  const all = linesOfGroup(document, group);
  const car = all.filter(x => halves(document, x.line, date));
  if (!car.length) return null;
  const whole = car.length === all.length;
  const part = (field) => {
    if (whole) return round(field === 'net' ? group.base : group.vat, 2);
    const own = sum(car.map(x => x.amounts[field]));
    const total = sum(all.map(x => x.amounts.vat));
    // A group that holds only a part of the document (an advance taken out) holds the same part of the car; the last cents are rounding.
    const same = isZero(total) || cmp(abs(sub(abs(group.vat), abs(total))), '0.02') <= 0;
    const value = round(same ? own : div(mul(own, abs(group.vat)), abs(total), 10), 2);
    return isNegative(value) !== isNegative(group.vat) ? neg(value) : value;
  };
  const net = part('net');
  const vat = part('vat');
  const gross = add(net, vat);
  const turn = (v) => (isNegative(gross) && !isZero(v) ? neg(v) : v);
  const half = round(div(abs(gross), '2', 6), 2);
  const deductible = round(div(mul(half, group.rate), add('100', group.rate), 10), 2);
  return { lines: car.map(x => x.line), whole, net, vat, half: turn(half), deductible: turn(deductible) };
}

/** The share of the cost a line of a car states (1 when it states none), a decimal text. */
export function costShareOf(line) {
  const own = line.vatDeduction?.businessShare;
  return own === undefined || own === null || own === '' ? '1' : div(num(own), '100', 6);
}

/**
 * The parts of the price of the running costs of a car on a purchase, all rates together. At a share of 50 % the cost is the half less its tax,
 * so its odd cent goes to the cost; at another share it is that share of the price without tax.
 * @returns {{lines: Set<object>, privateNet: string, vat: string, businessVat: string}} lines: the lines halved; privateNet: the price without
 *   tax that is no cost of the business; vat: the tax not deducted; businessVat: what of it falls on the business share
 */
export function halvedCars(document, date) {
  const out = { lines: new Set(), privateNet: '0', vat: '0', businessVat: '0' };
  if (!(document.lines || []).some(hasDeduction)) return out;
  for (const group of documentGroups(document)) {
    const car = halvedCar(document, group, date);
    if (!car) continue;
    const nets = car.lines.map(l => lineAmounts(l).net);
    const total = sum(nets);
    const share = isZero(total) ? '1' : div(sum(nets.map((n, i) => mul(n, costShareOf(car.lines[i])))), total, 10);
    const business = car.lines.every(l => cmp(costShareOf(l), '0.5') === 0) ? sub(car.half, car.deductible) : round(mul(car.net, share), 2);
    const left = sub(car.vat, car.deductible);
    out.privateNet = add(out.privateNet, sub(car.net, business));
    out.vat = add(out.vat, left);
    out.businessVat = add(out.businessVat, mul(left, share));
    car.lines.forEach(l => out.lines.add(l));
  }
  return out;
}

// The shares of the lines, weighted by their VAT (by their net amounts when the lines carry no tax, as in a reverse charge purchase).
function foldLines(document, lines, date) {
  const byVat = lines.some(x => !isZero(x.amounts.vat));
  let all = '0';
  let kept = '0';
  const codes = new Set();
  for (const { line, amounts } of lines) {
    const weight = byVat ? amounts.vat : amounts.net;
    const f = lineFactor(line, date);
    all = add(all, weight);
    kept = add(kept, mul(weight, f.factor));
    f.codes.forEach(c => codes.add(c));
  }
  return { share: isZero(all) ? '1' : div(kept, all, 10), problems: [...codes].map(c => problem(c, document, { severity: 'warning' })) };
}

/**
 * Applies the limits to the deductible tax of one VAT group (category and rate) of a purchase: a car at half by its
 * price with tax, the other lines by their shares. vat may carry the opposite sign of the group (a credit note).
 * @returns {{deductible: string, nonDeductible: string, share: string, problems: Array}|null}
 *   null when no line of the group says anything about its deduction
 */
export function applyDeduction(document, group, vat, date) {
  if (!(document.lines || []).some(hasDeduction)) return null;
  const lines = linesOfGroup(document, group);
  if (!lines.some(x => hasDeduction(x.line))) return null;
  const found = foldLines(document, lines, date);
  const car = halvedCar(document, group, date);
  let deductible = round(mul(vat, found.share), 2);
  if (car) {
    const flip = isNegative(vat) !== isNegative(group.vat);
    const others = lines.filter(x => !car.lines.includes(x.line));
    const rest = others.length ? round(mul(sub(vat, flip ? neg(car.vat) : car.vat), foldLines(document, others, date).share), 2) : '0';
    deductible = round(add(flip ? neg(car.deductible) : car.deductible, rest), 2);
  }
  return { deductible, nonDeductible: round(sub(vat, deductible), 2), share: round(found.share, 4), problems: found.problems };
}
