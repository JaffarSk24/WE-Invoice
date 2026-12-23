// The note in the review of an Inbox receipt about its eKasa lookup: the
// receipt still waits for eKasa, or eKasa answered after the user changed
// the draft, and the answer is applied only when the user says so.
import { h, icon } from '../../ui/dom.js';
import { t } from '../../i18n/index.js';
import { showError, showToast } from '../../ui/toast.js';
import { applyEkasaAnswer, askEkasaAgain } from './ekasa-queue.js';

export function ekasaNotice(store, doc) {
  const inbox = doc.inbox || {};
  if (doc.status !== 'TO_PROCESS') return null;
  if (inbox.ekasaFound) {
    const apply = h('button', { type: 'button', class: 'btn btn-sm', dataset: { action: 'apply-ekasa' },
      onclick: () => applyEkasaAnswer(store, doc, inbox.ekasaFound, { force: true }).catch(e => showError(e)) }, t('receipts.review.ekasaApply'));
    return h('p', { class: 'review-notice', role: 'note', dataset: { notice: 'ekasa-found' } }, icon('info'), t('receipts.review.ekasaFound'), ' ', apply);
  }
  if (inbox.ekasaLookup && inbox.ekasaLookup.state === 'PENDING') {
    // Asked again at once, also after the month of asking is over or a long backoff after a day offline.
    const again = h('button', { type: 'button', class: 'btn btn-sm', dataset: { action: 'ask-ekasa' },
      onclick: () => askEkasaAgain(store, doc.id).then(ok => { if (ok) showToast(t('receipts.review.ekasaAsked'), { type: 'info' }); }).catch(e => showError(e)) }, t('receipts.review.ekasaRetry'));
    return h('p', { class: 'review-notice', role: 'note', dataset: { notice: 'ekasa-waiting' } }, icon('clock'), t('receipts.review.ekasaWaiting'), ' ', again);
  }
  return null;
}
