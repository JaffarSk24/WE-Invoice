// How the company uses its car, put on the lines of a purchase. Fuel and the
// running costs of a passenger car also used otherwise carry half of the VAT
// (222/2004 § 85n ods. 3) and only a share of the cost (595/2003 § 19 ods. 2
// písm. t)); nobody should have to say so on every receipt. The company says
// once how its car is used (company.carUse), and every line that belongs to
// a car gets the deduction from it (line.vatDeduction, tax/deduction.js).
//
//   company.carUse = { kind, costShare }
//     SHARED            a passenger car also used privately: half of the VAT, costShare percent of the cost
//     BUSINESS_RECORDS  a passenger car used only for the business, with the electronic records of § 85n ods. 6
//     NOT_PASSENGER     a van, a truck or a machine: no limit
//     ASK               asked on every receipt
//   doc.inbox.carUse   the same shape: the choice on this document alone, stronger than the company's
//   doc.inbox.carUsed  the kind that held while the document waited, kept for the records and the cash journal
//
// A line set here carries vatDeduction.by = 'CAR_USE'. Any other
// vatDeduction is the user's own and is never touched; { by: 'USER' } alone
// says a line of a car is deducted in full because the user wants it so.
import { cmp, isNegative, isZero, sub, mul, div, round, sum } from '../money/index.js';
import { uuidv7 } from '../ids/index.js';
import { lineAmounts } from '../vat/lines.js';
import { carItem } from '../imports/inbox/item-car.js';
import { receiptDiscounts } from '../imports/inbox/receipt-items.js';

export const CAR_USE_KINDS = Object.freeze(['SHARED', 'BUSINESS_RECORDS', 'NOT_PASSENGER', 'ASK']);
/** The share of the cost offered first, and the flat share of 595/2003 § 19 ods. 2 písm. t). */
export const CAR_COST_SHARE_DEFAULT = '50';
export const CAR_COST_SHARE_FLAT = '80';
export const CAR_USE_MARK = 'CAR_USE';

const PURCHASES = new Set(['EXPENSE_RECEIPT', 'RECEIVED_INVOICE', 'RECEIVED_CREDIT_NOTE', 'RECEIVED_ADVANCE_TAX_DOC']);
const PERCENT = /^\d{1,3}([.,]\d{1,4})?$/;
const isItem = (l) => l && (!l.kind || l.kind === 'ITEM');
// A purchase read without its items (a PDF, a scan) has one name on all its lines, mostly the supplier's: the expense category tells what it is.
const BY_CATEGORY = { FUEL: 'FUEL', CAR: 'CAR' };
function categoryItem(doc) {
  const kind = BY_CATEGORY[doc?.expenseCategory];
  if (!kind || doc.inbox?.sources?.lines === 'ekasa') return null;
  const items = (doc.lines || []).filter(isItem);
  return items.length && items.every(l => l.name === items[0].name) && carItem(items[0].name) === null ? kind : null;
}

/** What a line of a purchase is to a vehicle (FUEL, CAR or null): by its name, else by the category of a purchase whose items are not known. */
export const carItemOf = (doc, line) => carItem(line.name) ?? categoryItem(doc);

/** Whether an item line lowers the price of its document (a discount): on a credit note entered with negative amounts it is the positive one. */
export function lowersPrice(doc, line) {
  const net = lineAmounts(line).net;
  return !isZero(net) && isNegative(net) !== isNegative(doc?.kind === 'RECEIVED_CREDIT_NOTE' ? sum((doc.lines || []).filter(isItem).map(l => lineAmounts(l).net)) : '0');
}

const waits = (doc) => Boolean(doc && doc.status === 'TO_PROCESS' && PURCHASES.has(doc.kind));

/** Whether the car of a purchase may still be told: a purchase that waits in the Inbox. */
export const takesCarUse = waits;

/** A percent text between 0 and 100 with a decimal point, or null. */
export function carCostShare(value) {
  const text = String(value ?? '').trim();
  if (!PERCENT.test(text)) return null;
  const share = text.replace(',', '.');
  return cmp(share, '100') <= 0 ? share : null;
}

/** A setting as it is stored, or null when it names no use of a car; a shared car without a share gets the first offered one. */
export function carUseOf(value) {
  if (!value || typeof value !== 'object' || !CAR_USE_KINDS.includes(value.kind)) return null;
  if (value.kind !== 'SHARED') return { kind: value.kind };
  const share = value.costShare === undefined || value.costShare === null || value.costShare === '' ? CAR_COST_SHARE_DEFAULT : carCostShare(value.costShare);
  return share === null ? null : { kind: 'SHARED', costShare: share };
}

// The answer that holds for a document: its own, else the company's; null while nobody answered.
function answerFor(doc, company) {
  const use = carUseOf(doc.inbox?.carUse) || carUseOf(company?.carUse);
  return use && use.kind !== 'ASK' ? use : null;
}

function deductionOf(use) {
  if (use?.kind === 'SHARED') return { vehicle: { category: 'M1', kind: 'RUNNING', use: 'MIXED' }, businessShare: use.costShare, by: CAR_USE_MARK };
  if (use?.kind === 'BUSINESS_RECORDS') return { vehicle: { category: 'M1', kind: 'RUNNING', use: 'EXCLUSIVE_BUSINESS', records: true }, by: CAR_USE_MARK };
  return null;
}

const own = (line) => Boolean(line.vatDeduction && typeof line.vatDeduction === 'object' && line.vatDeduction.by !== CAR_USE_MARK);
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

// The lines of the car: its items by their names, and the discounts on them, so the tax and the cost are those of what was paid.
function ofCar(doc) {
  const items = [...(doc.lines || []), ...(doc.inbox?.items?.left || [])].filter(isItem);
  const ids = new Set(items.filter(l => carItemOf(doc, l)).map(l => l.id));
  const discounts = ids.size ? items.filter(l => !ids.has(l.id) && lowersPrice(doc, l)) : [];
  if (!discounts.length) return ids;
  const owners = receiptDiscounts(doc);
  const lower = new Set(discounts.map(l => l.id));
  const only = (doc.lines || []).filter(l => isItem(l) && !lower.has(l.id)).every(l => ids.has(l.id));
  for (const l of discounts) if (owners.get(l.id) ? ids.has(owners.get(l.id)) : only) ids.add(l.id);
  return ids;
}

function withDeduction(line, wanted, car) {
  if (!isItem(line) || own(line)) return line;
  const next = wanted && car.has(line.id) ? wanted : null;
  if (same(line.vatDeduction, next)) return line;
  const { vatDeduction, ...rest } = line;
  void vatDeduction;
  return next ? { ...rest, vatDeduction: next } : rest;
}

// The same array when no line changed, so an unchanged document stays the same object.
function lines(list, wanted, car) {
  const next = list.map(l => withDeduction(l, wanted, car));
  return next.some((l, i) => l !== list[i]) ? next : list;
}

// The kind a document keeps: only one whose items are known, or one with a line of a car.
function keptKind(doc, company, all) {
  const use = carUseOf(doc.inbox?.carUse) || carUseOf(company?.carUse);
  if (!use || !(doc.inbox?.sources?.lines === 'ekasa' || all.some(l => isItem(l) && carItemOf(doc, l)))) return null;
  return use.kind;
}

/**
 * A purchase still in the Inbox with the deduction of its car lines, the
 * items left out of a receipt included. Lines with a deduction of their own
 * and any document already processed stay as they are.
 * @param {object} doc
 * @param {{carUse?: {kind: string, costShare?: string}}|null} company
 * @returns {object} the same object when nothing changed
 */
export function withCarUse(doc, company) {
  if (!waits(doc)) return doc;
  const wanted = deductionOf(answerFor(doc, company));
  const items = doc.inbox?.items;
  const current = doc.lines || [];
  const leftOut = items?.left || [];
  const car = ofCar(doc);
  const counted = lines(current, wanted, car);
  const left = lines(leftOut, wanted, car);
  const kept = keptKind(doc, company, [...current, ...leftOut]);
  if (counted === current && left === leftOut && kept === (doc.inbox?.carUsed ?? null)) return doc;
  const { carUsed, ...inbox } = doc.inbox || {};
  void carUsed;
  if (kept) inbox.carUsed = kept;
  if (items && left !== leftOut) inbox.items = { ...items, left };
  return { ...doc, lines: counted, ...(doc.inbox || kept ? { inbox } : {}) };
}

/** The counted lines of a purchase that belong to a car, whoever set their deduction. */
export function carLines(doc) {
  return (doc?.lines || []).filter(l => isItem(l) && carItemOf(doc, l)).map(l => ({ id: l.id, name: l.name, item: carItemOf(doc, l), deduction: l.vatDeduction || null }));
}

/**
 * Whether the user has to say how the car is used before the purchase may be
 * processed: it counts a line of a car, nothing says its deduction, and the
 * company has no answer (or wants to be asked each time).
 */
export function carUseAsk(doc, company) {
  if (!waits(doc) || answerFor(doc, company)) return false;
  return (doc.lines || []).some(l => isItem(l) && !own(l) && carItemOf(doc, l) !== null);
}

/**
 * The purchase with the use of the car chosen on it alone; its lines follow
 * at once. A null choice (or ASK) takes the own choice away: the company's
 * setting holds again with the next withCarUse(doc, company).
 * @param {object} doc
 * @param {{kind: string, costShare?: string}|null} choice
 */
export function setCarUse(doc, choice) {
  if (!waits(doc)) return doc;
  const use = carUseOf(choice);
  const { carUse, ...inbox } = doc.inbox || {};
  void carUse;
  const next = { ...doc, inbox: use && use.kind !== 'ASK' ? { ...inbox, carUse: use } : inbox };
  return withCarUse(next, null);
}

const firstOf = (list, field) => list.find(l => l[field])?.[field];

/**
 * The lines rebuilt from amounts typed by hand (one per rate), with the car
 * and the other goods of the purchase apart as they were: each new line is
 * split by the prices the document had at its rate, so a total typed by hand
 * neither deducts the fuel in full nor halves the rest.
 * @param {object} doc  the document before
 * @param {object[]} rebuilt  the lines drafted from the typed amounts
 * @returns {object[]} rebuilt itself when the document names no car, or was processed before its car was told
 */
export function splitRebuiltLines(doc, rebuilt) {
  const items = (doc.lines || []).filter(isItem);
  const ids = ofCar(doc);
  const car = items.filter(l => ids.has(l.id));
  if (!car.length || !(waits(doc) || car.some(l => l.vatDeduction))) return rebuilt;
  const others = items.filter(l => !ids.has(l.id));
  const netOf = (list) => sum(list.map(l => lineAmounts(l).net));
  const part = (line, source, unitPrice) => {
    const deduction = firstOf(source, 'vatDeduction');
    const name = firstOf(source.filter(l => ids.has(l.id) === (carItem(l.name) !== null)), 'name') || line.name;
    return { ...line, name, unitPrice, ...(deduction ? { vatDeduction: deduction } : {}) };
  };
  return rebuilt.flatMap((line) => {
    const rate = (l) => String(l.vatRate ?? '');
    const same = items.filter(l => rate(l) === rate(line));
    const at = same.length ? same : items;
    const total = netOf(at);
    const share = cmp(total, '0') > 0 || (doc.kind === 'RECEIVED_CREDIT_NOTE' && !isZero(total)) ? div(netOf(at.filter(l => ids.has(l.id))), total, 10) : '1';
    if (cmp(share, '1') >= 0 || !others.length) return [part(line, car, line.unitPrice)];
    if (cmp(share, '0') <= 0) return [part(line, others, line.unitPrice)];
    const own = round(mul(line.unitPrice, share), 2);
    return [part(line, car, own), { ...part(line, others, round(sub(line.unitPrice, own), 2)), id: uuidv7() }];
  });
}
