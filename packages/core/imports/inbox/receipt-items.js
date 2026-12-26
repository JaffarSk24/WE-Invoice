// The items of a receipt read from eKasa one by one: those that surely
// belong to the company are counted, a doubtful one (food, a bottle deposit,
// an item nobody has settled yet) is left out until the user switches it on.
// The state is kept in inbox.items: what the whole receipt was, a row for
// every item and the lines left out. doc.lines and doc.totals hold only what
// is counted, so VAT, books, payments and reports read the receipt as ever.
import { add, sub, mul, div, neg, abs, round, sum, cmp, isZero } from '../../money/index.js';
import { receivedTotals } from './draft.js';
import { builtInClass, itemClass, itemKey } from './item-class.js';

const isItem = (l) => l && (!l.kind || l.kind === 'ITEM');
const itemsOf = (doc) => doc?.inbox?.items || null;
const total = (values) => round(sum(values), 2);
const lineGross = (l) => round(mul(l.qty ?? '1', l.unitPrice || '0'), 2);

// The row of a breakdown a line is in: its rate, or the lines without VAT.
function sameRow(row, line) {
  const taxed = (line.vatCategory || 'S') === 'S' && line.vatRate != null && !isZero(line.vatRate);
  return taxed ? row.category === 'S' && cmp(row.rate, line.vatRate) === 0 : row.category === (line.vatCategory === 'S' ? 'O' : line.vatCategory);
}

// The gross of every line. The price of one piece is rounded to four places, so with many pieces a line may miss its
// printed price by a cent: the difference to its breakdown row goes to the line with the most pieces.
function grosses(lines, breakdown) {
  const out = new Map(lines.map(l => [l.id, lineGross(l)]));
  for (const row of breakdown) {
    const mine = lines.filter(l => sameRow(row, l));
    if (!mine.length) continue;
    const gap = sub(add(row.base, row.vat), sum(mine.map(l => out.get(l.id))));
    const most = mine.reduce((a, b) => (cmp(b.qty ?? '1', a.qty ?? '1') > 0 ? b : a));
    if (!isZero(gap) && cmp(abs(gap), add('0.01', mul(abs(most.qty ?? '1'), '0.00005'))) <= 0) out.set(most.id, round(add(out.get(most.id), gap), 2));
  }
  return out;
}

const isPriced = (row) => cmp(row.gross, '0') > 0;
const ratesOf = (lines) => new Map(lines.map(l => [l.id, round(l.vatRate || '0', 2)]));

// The rows a discount can lower: those of its own VAT rate, all of them when that rate holds no item worth it.
function withinRate(rows, row, rateOf) {
  const same = rows.filter(r => rateOf.get(r.id) === rateOf.get(row.id));
  return same.some(isPriced) && cmp(add(sum(same.map(r => r.gross)), row.gross), '0') >= 0 ? same : rows;
}

/**
 * The row each discount (a negative line) belongs to, among the items of its
 * rate before it: the item of the same name, else the last one of its own
 * class, else, when the discount has no class of its own, the last one. A
 * discount no item can carry (it is larger, or there is no such item) is one
 * of the whole receipt: null, as is a row of 0.00, which is worth no question.
 */
function discountOwners(rows, rateOf) {
  const left = new Map(rows.map(r => [r.id, r.gross]));
  const owners = new Map();
  rows.forEach((row, at) => {
    if (isPriced(row)) return;
    const before = withinRate(rows.slice(0, at).filter(isPriced), row, rateOf).reverse();
    const own = builtInClass(row.name);
    const known = own.sure || own.reason !== 'UNKNOWN';
    const alike = (r) => { const c = builtInClass(r.name); return c.sure === own.sure && c.reason === own.reason; };
    const wanted = before.find(r => itemKey(r.name) === itemKey(row.name)) || (known ? before.find(alike) : before[0]);
    const fits = wanted && !isZero(row.gross) && cmp(add(left.get(wanted.id), row.gross), '0') >= 0;
    if (fits) left.set(wanted.id, add(left.get(wanted.id), row.gross));
    owners.set(row.id, fits ? wanted.id : null);
  });
  return owners;
}

/**
 * Every discount with the state of the item it belongs to. One of the whole
 * receipt lowers the counted items while they are worth more than it, else
 * those left out when they can carry it, so a discount on the groceries never
 * eats the cost of the fuel; with nothing counted it is left out as well.
 */
function settleDiscounts(rows, owners, rateOf) {
  const byId = new Map(rows.map(r => [r.id, r]));
  const any = rows.some(r => isPriced(r) && r.on);
  const done = new Map();
  for (const r of rows) {
    const owner = byId.get(owners.get(r.id));
    if (!owners.has(r.id)) done.set(r.id, r);
    else if (owner) done.set(r.id, { ...r, on: owner.on, sure: owner.sure, reason: owner.reason });
  }
  for (const r of rows.filter(row => !done.has(row.id))) {
    const near = withinRate([...done.values()], r, rateOf);
    const after = (on) => add(sum(near.filter(n => n.on === on).map(n => n.gross)), r.gross);
    done.set(r.id, { ...r, on: any && (isZero(r.gross) || cmp(after(true), '0') > 0 || cmp(after(false), '0') < 0), sure: true, reason: null });
  }
  return rows.map(r => done.get(r.id));
}

// The breakdown of the whole receipt less the lines left out, per rate.
function restOf(full, left, grossOf) {
  const out = [];
  for (const row of full.breakdown) {
    const off = left.filter(l => sameRow(row, l)).map(l => grossOf.get(l.id));
    if (!off.length) { out.push({ ...row }); continue; }
    const rest = round(sub(add(row.base, row.vat), sum(off)), 2);
    if (isZero(rest)) continue;
    const base = row.category === 'S' ? round(div(mul(rest, '100'), add('100', row.rate), 6), 2) : rest;
    out.push({ ...row, base, vat: round(sub(rest, base), 2) });
  }
  return out;
}

// The document with these rows: lines on and off, and the totals of what is on.
function withRows(doc, items, rows, confirmedAt) {
  const lineOf = new Map([...items.left, ...doc.lines].filter(isItem).map(l => [l.id, l]));
  const known = rows.filter(r => lineOf.has(r.id));
  const on = known.filter(r => r.on).map(r => lineOf.get(r.id));
  const left = known.filter(r => !r.on).map(r => lineOf.get(r.id));
  const { full } = items;
  const grossOf = new Map(known.map(r => [r.id, r.gross]));
  const next = { ...doc, lines: [...on, ...doc.lines.filter(l => !isItem(l))] };
  if (!left.length) next.totals = receivedTotals(next, { net: full.net, vat: full.vat, total: full.gross, breakdown: full.breakdown });
  else {
    const breakdown = on.length ? restOf(full, left, grossOf) : [];
    const gross = on.length ? round(sub(full.gross, sum(left.map(l => grossOf.get(l.id)))), 2) : '0.00';
    next.totals = { ...receivedTotals(next, { net: total(breakdown.map(b => b.base)), vat: total(breakdown.map(b => b.vat)), total: gross }), breakdown };
  }
  next.inbox = { ...doc.inbox, items: { ...items, rows, left, confirmedAt } };
  return next;
}

/**
 * A receipt still in the Inbox with its items sorted: the doubtful ones are
 * left out. Unchanged when it is no such receipt or its items are sorted.
 * @param {object} doc
 * @param {{learned?: object}} [options]  what learnFromPurchases returned
 */
export function withReceiptItems(doc, { learned = null } = {}) {
  if (doc?.kind !== 'EXPENSE_RECEIPT' || doc.status !== 'TO_PROCESS' || doc.inbox?.sources?.lines !== 'ekasa' || itemsOf(doc)) return doc;
  const lines = (doc.lines || []).filter(isItem);
  if (!lines.length || !doc.totals) return doc;
  const { net, vat, gross, breakdown = [] } = doc.totals;
  const full = { net, vat, gross, breakdown: breakdown.map(b => ({ ...b })) };
  const grossOf = grosses(lines, full.breakdown);
  // A receipt of returned goods alone has nothing to choose from.
  if (![...grossOf.values()].some(g => cmp(g, '0') > 0)) return doc;
  const context = { learned, seller: doc.seller, company: doc.buyer };
  const classed = lines.map(l => ({ id: l.id, name: l.name || '', gross: grossOf.get(l.id), ...itemClass(l.name, context) }));
  const rateOf = ratesOf(lines);
  const owners = discountOwners(classed, rateOf);
  const rows = classed.map(({ id, name, gross: price, sure, reason }) => ({ id, name, gross: price, on: sure, sure, reason }));
  return withRows(doc, { paid: gross, full, left: [] }, settleDiscounts(rows, owners, rateOf), null);
}

/** The item each discount of a sorted receipt belongs to, by line id; null for one of the whole receipt, and no entry for a priced item. */
export function receiptDiscounts(doc) {
  const items = itemsOf(doc);
  return items ? discountOwners(items.rows, ratesOf([...items.left, ...doc.lines].filter(isItem))) : new Map();
}

function switched(doc, wanted) {
  const items = itemsOf(doc);
  if (!items) return doc;
  const rateOf = ratesOf([...items.left, ...doc.lines].filter(isItem));
  const owners = discountOwners(items.rows, rateOf);
  const rows = items.rows.map(r => (owners.has(r.id) ? r : { ...r, on: wanted(r, owners) }));
  return withRows(doc, items, settleDiscounts(rows, owners, rateOf), null);
}

/** The receipt with one item counted or left out; a discount goes with the item it belongs to, whichever of the two is switched. */
export function setReceiptItem(doc, lineId, on) {
  return switched(doc, (r, owners) => (r.id === (owners.get(lineId) || lineId) ? Boolean(on) : r.on));
}

/** The receipt with every item counted, or every item left out. */
export function setAllReceiptItems(doc, on) {
  return switched(doc, () => Boolean(on));
}

/** The receipt with only the sure items counted. */
export function setSureReceiptItems(doc) {
  return switched(doc, r => r.sure);
}

/** The receipt whose items the user confirmed as they stand. */
export function confirmReceiptItems(doc, at) {
  return itemsOf(doc) ? { ...doc, inbox: { ...doc.inbox, items: { ...itemsOf(doc), confirmedAt: at } } } : doc;
}

/** Whether the user still has to look at a doubtful item. */
export function receiptItemsAsk(doc) {
  const items = itemsOf(doc);
  return Boolean(items && !items.confirmedAt && items.rows.some(r => !r.sure));
}

/** Whether no item of the receipt is counted. */
export function receiptItemsAllOff(doc) {
  const items = itemsOf(doc);
  return Boolean(items && items.rows.length && !items.rows.some(r => r.on));
}

/** Whether a discount takes more than the items counted cost, though the receipt was paid: such a part is no purchase. */
export function receiptItemsBelowZero(doc) {
  const items = itemsOf(doc);
  return Boolean(items && cmp(items.paid, '0') > 0 && cmp(doc.totals.gross, '0') < 0);
}

/** What was paid for the whole receipt, the items left out included. */
export function receiptPaidTotal(doc) {
  return itemsOf(doc)?.paid ?? doc?.totals?.gross;
}

/** The part of the paid total that is not counted. */
export function receiptLeftOut(doc) {
  const items = itemsOf(doc);
  return items ? round(add(items.paid, neg(doc.totals?.gross || '0')), 2) : '0.00';
}

/** The receipt without its items: the amounts were typed by hand, so nothing is left out any more. */
export function dropReceiptItems(doc) {
  if (!itemsOf(doc)) return doc;
  const { items, ...inbox } = doc.inbox;
  void items;
  return { ...doc, inbox };
}
