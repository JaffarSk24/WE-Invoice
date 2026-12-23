// The receipt part of the review: what to check on a receipt that waits in
// the Inbox (inbox.warnings) and its items, the doubtful ones off
// (receipt-items.js). The document is confirmed with the form as any other.
import { h } from '../../ui/dom.js';
import { t } from '../../i18n/index.js';
import { receiptItemsPanel } from './receipt-items.js';

/** Whether a document gets the receipt part of the review: a receipt still in the Inbox. */
export const isReceiptInReview = (doc) => Boolean(doc) && doc.kind === 'EXPENSE_RECEIPT' && doc.status === 'TO_PROCESS';

/** The short marker of an Inbox row: a receipt that still waits for eKasa. */
export function receiptMarker(doc) {
  return isReceiptInReview(doc) && doc.inbox?.ekasaLookup?.state === 'PENDING' ? 'ekasaPending' : null;
}

/** What the review tells to check: the code of each warning (a recognition warning carries ": detail"), once, only those with a text. */
export function reviewReasons(warnings) {
  const codes = [...new Set((warnings || []).map(w => String(w).split(':')[0].trim()).filter(Boolean))];
  return codes.filter(c => t(`receipts.reason.${c}`) !== `receipts.reason.${c}`);
}

/**
 * The receipt block of the review; null for any other document and for a receipt with nothing to say.
 * @param {{writable: boolean, onAmounts?: (amounts: {net: string, vat: string, total: string}) => void}} options
 *   onAmounts: told the new amounts when an item is switched on or off
 */
export function receiptReviewPanel(store, doc, { writable, onAmounts = () => {} }) {
  if (!isReceiptInReview(doc)) return null;
  const reasons = reviewReasons(doc.inbox?.warnings);
  const items = receiptItemsPanel(store, doc, { writable, onAmounts });
  if (!reasons.length && !items) return null;
  return h('section', { class: 'card review-receipt', dataset: { panel: 'receipt-review' } },
    reasons.length ? h('div', { dataset: { block: 'reasons' } }, h('h3', {}, t('receipts.review.reasons')),
      h('ul', {}, ...reasons.map(code => h('li', { dataset: { reason: code } }, t(`receipts.reason.${code}`))))) : null,
    items);
}
