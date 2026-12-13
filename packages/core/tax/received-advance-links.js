// The link between a received final invoice and the advance tax documents it settles (222/2004 § 49 ods. 1, § 51 ods. 1 písm. a)). The final invoice
// deducts only the rest of the tax when it carries ADVANCE_DEDUCTION to the advance document (tax/advances.js); without the link it deducts its whole tax
// again. These helpers offer the open advance documents of the supplier, write the link and find the final invoices that lack it.
import { add, cmp, round, sum } from '../money/index.js';
import { documentGroups } from './amounts.js';
import { sameSupplier } from '../payments/advances.js';
import { hasNegativeLine, receivedAdvancesOf } from './advances.js';

export const RECEIVED_ADVANCE_KIND = 'RECEIVED_ADVANCE_TAX_DOC';
const CLOSED = ['DRAFT', 'CANCELLED'];
const open = (d) => Boolean(d) && !d.deleted && !CLOSED.includes(d.status);
const currencyOf = (d) => d.currency || 'EUR';
const idsOf = (documents) => new Map((documents || []).filter(d => d && !d.deleted).map(d => [d.id, d]));

/** The advance document the final invoices of the company already deduct: id -> the final invoice. */
function deductedBy(documents) {
  const byId = idsOf(documents);
  const out = new Map();
  for (const d of byId.values()) {
    if (d.kind !== 'RECEIVED_INVOICE' || !open(d)) continue;
    for (const a of receivedAdvancesOf(d, byId)) if (!out.has(a.doc.id)) out.set(a.doc.id, d);
  }
  return out;
}

/** The open advance tax documents of the same supplier and currency that no final invoice deducts yet: what the user may link on a final invoice. */
export function advanceDocsFor(invoice, documents) {
  if (!invoice || invoice.kind !== 'RECEIVED_INVOICE') return [];
  const taken = deductedBy(documents);
  return (documents || []).filter(d => d.id !== invoice.id && d.kind === RECEIVED_ADVANCE_KIND && open(d) && !taken.has(d.id)
    && currencyOf(d) === currencyOf(invoice) && sameSupplier(invoice.seller, d.seller));
}

/** The advance tax documents a final invoice deducts by a direct link: [{advance, docId}] (advance is null when the document is gone). */
export function deductedAdvanceDocsOf(invoice, documents) {
  return (invoice.links || []).filter(l => l.kind === 'ADVANCE_DEDUCTION')
    .map(l => ({ docId: l.docId, advance: (documents || []).find(d => d.id === l.docId && d.kind === RECEIVED_ADVANCE_KIND && open(d)) || null }))
    .filter(x => x.advance || !(documents || []).some(d => d.id === x.docId && d.kind !== RECEIVED_ADVANCE_KIND));
}

/** The final invoice with a link that deducts the advance tax document (the whole of it: the link carries no amount). */
export function withAdvanceDeduction(invoice, advance) {
  const links = (invoice.links || []).filter(l => !(l.kind === 'ADVANCE_DEDUCTION' && l.docId === advance.id));
  return { ...invoice, links: [...links, { kind: 'ADVANCE_DEDUCTION', docId: advance.id }] };
}

/** The final invoice without its deduction link to the advance tax document. */
export function withoutAdvanceDeduction(invoice, advanceId) {
  return { ...invoice, links: (invoice.links || []).filter(l => !(l.kind === 'ADVANCE_DEDUCTION' && l.docId === advanceId)) };
}

const grossOf = (d) => round(sum(documentGroups(d).map(g => add(g.base, g.vat))), 2);

/**
 * The final invoices that follow an advance tax document of the same supplier without any link to it, while no other final invoice deducts the advance:
 * [{invoice, advances}]. Such an invoice deducts its whole tax again. A final invoice that already shows the advance as a negative line needs no link, a
 * smaller invoice than the advance is no final invoice of it, and of several candidates only the first (by date, then id) is named, so one advance warns once.
 */
export function unlinkedAdvanceDocs(documents) {
  const taken = deductedBy(documents);
  const advances = (documents || []).filter(d => d.kind === RECEIVED_ADVANCE_KIND && open(d) && !taken.has(d.id));
  if (!advances.length) return [];
  const invoices = documents.filter(d => d.kind === 'RECEIVED_INVOICE' && open(d) && !hasNegativeLine(d))
    .sort((a, b) => String(a.issueDate || '').localeCompare(String(b.issueDate || '')) || String(a.id).localeCompare(String(b.id)));
  const out = new Map();
  for (const a of advances) {
    const invoice = invoices.find(i => currencyOf(a) === currencyOf(i) && sameSupplier(i.seller, a.seller) && (!a.issueDate || !i.issueDate || a.issueDate <= i.issueDate)
      && cmp(grossOf(i), grossOf(a)) >= 0);
    if (!invoice) continue;
    if (!out.has(invoice.id)) out.set(invoice.id, { invoice, advances: [] });
    out.get(invoice.id).advances.push(a);
  }
  return invoices.filter(i => out.has(i.id)).map(i => out.get(i.id));
}
