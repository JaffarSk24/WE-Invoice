// eKasa answered for a draft waiting in the Inbox, and the receipt turned
// out to be the company's own (issued for the cash payment of its invoice).
// It is income: the receipt and its file go onto the payment it confirms
// and the draft leaves the Inbox. Without one clear payment, or when the
// user already worked with the draft, it stays
// with the reason, and nothing confirms it as an expense.
import { isOwnReceipt, paymentForReceipt, withEkasaReceipt } from '@we-invoice/core';
import { draftFingerprint, isTransient } from './ekasa-lookup.js';
import { dropFile } from './receipt-paper.js';

/**
 * @param {{now: Date, attachment?: object|null, keep?: boolean}} options
 *   attachment: the PDF of the answer, stored, that takes the place of the camera frame; keep: the draft is not to be tied (the receipt is in the books already)
 * @returns {Promise<string|null>} the id of the document whose payment took the receipt, or null when the draft stays
 */
export async function ownReceiptAnswer(store, draft, data, { now, attachment = null, keep = false }) {
  const { cameraFrame, ekasaFound, ...inbox } = draft.inbox || {};
  void ekasaFound;
  const attachments = (draft.attachments || []).map(a => (attachment && a.id === cameraFrame ? attachment : a));
  // A draft with a payment, a voucher or a note of the user is work that must not disappear with it.
  const paid = (draft.payments || []).length || draft.note || store.list('documents').some(d => d.paysDocId === draft.id);
  const untouched = !paid && draftFingerprint(draft) === inbox.ekasaLookup?.fingerprint;
  const hit = untouched && !keep ? paymentForReceipt({ ...data, invoiceNumber: inbox.invoiceNumber || null }, store.list('documents')) : null;
  if (hit) {
    const { payments } = withEkasaReceipt(hit.doc, hit.payment.id, data);
    await store.update('documents', hit.doc.id, { payments, attachments: [...(hit.doc.attachments || []), ...attachments] });
    await store.remove('documents', draft.id);
  } else {
    const warnings = [...new Set([...(inbox.warnings || []).filter(w => !isTransient(w)), 'OWN_EKASA_RECEIPT'])];
    const ekasaLookup = { ...inbox.ekasaLookup, state: 'DONE', nextAt: null, lastError: null, readAt: now.toISOString() };
    await store.update('documents', draft.id, { attachments, inbox: { ...inbox, ...(cameraFrame && !attachment ? { cameraFrame } : {}), ownReceipt: true, warnings, ekasaLookup } });
  }
  if (attachment) await dropFile(cameraFrame);
  return hit ? hit.doc.id : null;
}

/**
 * Marks the Inbox drafts that hold the company's own receipt as an answer kept aside: versions before 0.1.30 kept it there like a receipt
 * of a supplier. The draft stays, with what the user typed.
 */
export async function markOwnAnswersKeptAside(store, now) {
  const company = store.company();
  const own = store.list('documents').filter(d => d.status === 'TO_PROCESS' && !d.deleted && d.inbox?.ekasaFound && !d.inbox.ownReceipt && isOwnReceipt(d.inbox.ekasaFound, company));
  for (const doc of own) await ownReceiptAnswer(store, doc, doc.inbox.ekasaFound, { now, keep: true });
}
