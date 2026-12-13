// The advance tax documents deducted on a final invoice, issued or received (tax/records.js, accounting/facts/payer-purchase.js).
import { add, sub, mul, div, round, sum, cmp, abs } from '../money/index.js';
import { documentGroups, withoutAdvances } from './amounts.js';

// Advance tax documents deducted on a final invoice: linked directly, or
// through the proforma they were issued for.
export function advancesOf(invoice, byId, advanceKind = 'ADVANCE_TAX_DOC', linkKinds = ['ADVANCE_DEDUCTION']) {
  const out = [];
  for (const link of invoice.links || []) {
    if (!linkKinds.includes(link.kind)) continue;
    const target = byId.get(link.docId);
    if (!target) continue;
    const advances = target.kind === advanceKind
      ? [target]
      : [...byId.values()].filter(d => d.kind === advanceKind && !d.deleted && d.status !== 'CANCELLED' && d.status !== 'DRAFT' && (d.links || []).some(l => l.kind === 'FROM_PROFORMA' && l.docId === target.id));
    const total = round(sum(advances.map(a => round(sum(documentGroups(a).map(g => add(g.base, g.vat))), 2))), 2);
    for (const advance of advances) {
      const groups = documentGroups(advance);
      const gross = round(sum(groups.map(g => add(g.base, g.vat))), 2);
      // A direct link cuts the advance by its amount; a link to the proforma cuts it by its share of the amount.
      const share = target.kind === advanceKind ? link.amount : (link.amount && cmp(total, '0') > 0 ? div(mul(link.amount, gross), total, 2) : null);
      const amount = (target.kind !== advanceKind || link.kind === 'ADVANCE_DEDUCTION') && share && cmp(share, gross) < 0 ? share : null;
      const at = out.findIndex(o => o.doc.id === advance.id);
      if (at < 0) out.push({ doc: advance, groups, gross, amount });
      else if (amount && (!out[at].amount || cmp(amount, out[at].amount) < 0)) out[at].amount = amount;
    }
  }
  return out;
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
