// A self-billed invoice the customer made out for the company: shared by the
// card of a document and the bulk actions of the sales list.

const sameId = (a, b) => Boolean(a) && Boolean(b) && String(a).replace(/\s/g, '').toUpperCase() === String(b).replace(/\s/g, '').toUpperCase();

/**
 * Whether a document is a self-billed invoice the customer made out for the company: its document, typed in from
 * the received document form. It is not sent, copied or edited as an invoice of the company, and it is corrected
 * in the form it was typed in.
 */
export function selfBilledForCompany(doc, company) {
  if (!doc || doc.kind !== 'SELF_BILLING' || !company) return false;
  return sameId(doc.seller?.ico, company.ico) || sameId(doc.seller?.icDph, company.icDph);
}
