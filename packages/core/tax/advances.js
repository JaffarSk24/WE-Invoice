// The advance tax documents deducted on a final invoice, issued or received (tax/records.js, accounting/facts/payer-purchase.js).
import { add, sub, mul, div, round, sum, cmp, abs } from '../money/index.js';
import { documentGroups, withoutAdvances } from './amounts.js';

// The advance documents a link reaches: the document itself, or the advances issued for the proforma it points to.
function reached(link, byId, advanceKind) {
  const target = byId.get(link.docId);
  if (!target) return null;
  const advances = target.kind === advanceKind
    ? [target]
    : [...byId.values()].filter(d => d.kind === advanceKind && !d.deleted && d.status !== 'CANCELLED' && d.status !== 'DRAFT' && (d.links || []).some(l => l.kind === 'FROM_PROFORMA' && l.docId === target.id));
  const total = round(sum(advances.map(a => grossOf(a))), 2);
  return { target, advances, total };
}

export const grossOf = (advance) => round(sum(documentGroups(advance).map(g => add(g.base, g.vat))), 2);
const dateOf = (d) => d.taxDate || d.issueDate || d.receivedDate || '';

// What a link asks to take off an advance: its amount (a link to the proforma: its share), or the whole advance.
function requested(link, via, advance, gross, advanceKind) {
  const share = via.target.kind === advanceKind ? link.amount : (link.amount && cmp(via.total, '0') > 0 ? div(mul(link.amount, gross), via.total, 2) : null);
  const amount = (via.target.kind !== advanceKind || link.kind === 'ADVANCE_DEDUCTION') && share && cmp(share, gross) < 0 ? share : null;
  return amount || gross;
}

// The documents that take something off the advance, in date order: what each asks and what it really gets (no more than is left).
function takers(advance, byId, advanceKind, linkKinds) {
  const gross = grossOf(advance);
  const found = [];
  for (const d of byId.values()) {
    if (d === advance || d.deleted || d.status === 'CANCELLED' || d.status === 'DRAFT' || !(d.links || []).length) continue;
    let ask = '0';
    for (const link of d.links) {
      if (!linkKinds.includes(link.kind)) continue;
      const via = reached(link, byId, advanceKind);
      if (via && via.advances.some(a => a.id === advance.id)) ask = add(ask, requested(link, via, advance, gross, advanceKind));
    }
    if (cmp(ask, '0') > 0) found.push({ doc: d, ask });
  }
  found.sort((a, b) => `${dateOf(a.doc)}|${a.doc.id}`.localeCompare(`${dateOf(b.doc)}|${b.doc.id}`));
  let used = '0';
  return found.map(f => {
    const left = sub(gross, used);
    const got = cmp(f.ask, left) > 0 ? left : f.ask;
    const row = { ...f, before: used, got, capped: cmp(f.ask, left) > 0 };
    used = add(used, got);
    return row;
  });
}

// Advance tax documents deducted on a final invoice: linked directly, or
// through the proforma they were issued for. All the final invoices of an advance together take off no more than its gross:
// the later one gets what is left (before: what the earlier ones took, capped: the link asks for more than is left).
export function advancesOf(invoice, byId, advanceKind = 'ADVANCE_TAX_DOC', linkKinds = ['ADVANCE_DEDUCTION']) {
  const out = [];
  for (const link of invoice.links || []) {
    if (!linkKinds.includes(link.kind)) continue;
    const via = reached(link, byId, advanceKind);
    if (!via) continue;
    for (const advance of via.advances) {
      const groups = documentGroups(advance);
      const gross = grossOf(advance);
      // A direct link cuts the advance by its amount; a link to the proforma cuts it by its share of the amount.
      const row = takers(advance, byId, advanceKind, linkKinds).find(t => t.doc.id === invoice.id);
      const got = row ? row.got : requested(link, via, advance, gross, advanceKind);
      const before = row ? row.before : '0';
      const amount = cmp(got, gross) < 0 ? got : null;
      const at = out.findIndex(o => o.doc.id === advance.id);
      if (at < 0) out.push({ doc: advance, groups, gross, amount, before, capped: !!row?.capped });
      else if (amount && (!out[at].amount || cmp(amount, out[at].amount) < 0)) out[at].amount = amount;
    }
  }
  return out;
}

/** How much of the advance the final invoices take off, no more than its gross (the checks tell a partly deducted advance from a settled one). */
export function deductedOf(advance, byId, advanceKind = 'ADVANCE_TAX_DOC', linkKinds = ['ADVANCE_DEDUCTION']) {
  return round(sum(takers(advance, byId, advanceKind, linkKinds).map(t => t.got)), 2);
}

// The advance tax documents a supplier issued to the payments deducted on a received final invoice: linked directly (ADVANCE_DEDUCTION) or through
// the proforma the invoice settles (ADVANCE_PAID). Each carries its document, so the books can read the tax deducted on it.
// A cancelled or draft advance document deducts nothing, so a direct link to one is dropped (the checks raise ADVANCE_LINK_BROKEN).
export function receivedAdvancesOf(invoice, byId) {
  return advancesOf(invoice, byId, 'RECEIVED_ADVANCE_TAX_DOC', ['ADVANCE_DEDUCTION', 'ADVANCE_PAID']).filter(a => a.doc.status !== 'CANCELLED' && a.doc.status !== 'DRAFT');
}

/** True when a line of the document is negative: the supplier shows the advance already taken off in the lines. */
export const hasNegativeLine = (d) => (d.lines || []).some(l => cmp(mul(l.unitPrice || '0', l.qty || '1'), '0') < 0);

/**
 * How a received final invoice lays out the advances it settles. Suppliers write it two ways: the whole supply in the lines with the advance as
 * prepaid (TAKEN_OFF here: the advance is taken off as on the sale side), or the advance already taken off by negative lines (IN_LINES: nothing is
 * taken off). When the lines fit neither, UNKNOWN: nothing is taken off and the user is told to fix the links before filing.
 * @returns {'NONE'|'TAKEN_OFF'|'IN_LINES'|'UNKNOWN'}
 */
export function receivedAdvanceShape(invoice, advances) {
  if (!advances.length) return 'NONE';
  const whole = round(sum(documentGroups(invoice).map(g => add(g.base, g.vat))), 2);
  const taken = round(sum(advances.map(a => (a.amount && cmp(a.amount, a.gross) < 0 ? a.amount : a.gross))), 2);
  const payable = invoice.totals && typeof invoice.totals.payable === 'string' && invoice.totals.payable !== '' ? invoice.totals.payable : null;
  const near = (x, y) => payable !== null && cmp(abs(sub(x, y)), '0.01') <= 0;
  if (near(sub(whole, taken), payable)) return 'TAKEN_OFF';
  // The advance is in the lines only when a line is negative: the total alone (an imported invoice has payable = gross) takes nothing off.
  return near(whole, payable) && hasNegativeLine(invoice) ? 'IN_LINES' : 'UNKNOWN';
}

/** The groups of a received final invoice without the advances it settles, and whether the lines fit no layout (the caller raises RECEIVED_ADVANCE_SHAPE_UNKNOWN in the period the invoice is placed in). */
export function withoutReceivedAdvances(invoice, groups, ctx) {
  const advances = receivedAdvancesOf(invoice, ctx.byId);
  const shape = receivedAdvanceShape(invoice, advances);
  return { groups: shape === 'TAKEN_OFF' ? withoutAdvances(groups, advances) : groups, unknown: shape === 'UNKNOWN' };
}
