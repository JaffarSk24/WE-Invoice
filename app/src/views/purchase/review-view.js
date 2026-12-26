// The review of one received document: the file on the left, the form on
// the right. A document from the Inbox is confirmed here ("Potvrdiť a
// uložiť"); a processed one is edited, paid or deleted; "new" types one
// in by hand. Recognised values the core was unsure of are marked. A
// document paid in cash is recorded as paid from the cash book on its day.
// After a save or a payment an invoice and its paid proforma are linked
// (advances.js), so a bill paid in advance is not offered for payment again.
import { withSelfBilledRate } from './review-fx.js';
import { fetchEcbRate } from '../editor/fx.js';
import { amountDue, cmp, ekasaNeeded, receiptItemsAllOff, receiptWithoutIcDph } from '@we-invoice/core';
import { openEkasaDialog } from '../money/payments/ekasa-dialog.js';
import { h, icon, append } from '../../ui/dom.js';
import { refreshIcons } from '../../ui/icons.js';
import { t } from '../../i18n/index.js';
import { showToast, showError } from '../../ui/toast.js';
import { confirmDialog } from '../../ui/modal.js';
import { navigate } from '../../router.js';
import { statusBadge } from '../../components/status-badge.js';
import { emptyState } from '../../components/empty-state.js';
import { todayLocal, formatDate } from '../../components/dates.js';
import { formatAmount } from '../../components/decimal.js';
import { isDemo } from '../shell/demo-mode.js';
import { storeOrNull, canWrite, receivedStatus } from './data.js';
import { createReviewForm } from './review-form.js';
import { createPreview } from './preview.js';
import { validateValues, valuesOf, isOwnParty, amountsEdited } from './review-values.js';
import { blankDocument, saveDocument, recordPayment, deleteDocument, pickedValue } from './review-actions.js';
import { openPaymentDialog } from './payment-dialog.js';
import { confidenceChip } from './columns.js';
import { settleAdvances } from './advances.js';
import { advancePanel } from './advance-panel.js';
import { ekasaNotice } from './ekasa-notice.js';
import { receiptReviewPanel, isReceiptInReview } from './receipt-review.js';
import { readyItems, storeReadyItems, receiptLeftOutBlock } from './receipt-items.js';
import { receiptCarPanel } from './receipt-car.js';
import { manualCar } from './manual-car.js';

// A received document whose supplier is the company itself (a copy of its own document, or a credit note its
// customer made out for it) that the review did not offer as a self-billed invoice: the user is told so.
// A VAT payer deducts nothing from an eKasa receipt whose seller has no IČ DPH.
const noDeduction = (doc, company) => company?.vatMode === 'PAYER' && receiptWithoutIcDph(doc, { partner: doc.seller || {} });
const ownSupplier = (doc, company) => doc.kind !== 'SELF_BILLING' && valuesOf(doc, { company }).kind !== 'SELF_BILLING' && isOwnParty(doc.seller, company);
const listOf = (kind) => (kind === 'EXPENSE_RECEIPT' ? 'expenses' : kind === 'SELF_BILLING' ? 'invoices' : 'received');
const pastDue = (doc, today) => Boolean(doc.dueDate && doc.dueDate < today && doc.totals && cmp(amountDue(doc), '0') > 0);

function paymentInfo(doc) {
  if (!doc.totals || doc.status === 'TO_PROCESS') return null;
  const due = amountDue(doc);
  if (cmp(due, '0') <= 0) return null;
  const rows = [
    [t('purchase.payment.due'), formatAmount(due, doc.currency || 'EUR')],
    doc.payee && doc.payee.iban ? [t('purchase.field.iban'), doc.payee.iban] : null,
    doc.vs ? [t('purchase.field.vs'), doc.vs] : null
  ].filter(Boolean);
  return h('dl', { class: 'payment-info card' }, rows.map(([k, v]) => [h('dt', {}, k), h('dd', {}, v)]));
}

export function renderReview(root, { id, route, ctx, newKind = null }) {
  const store = storeOrNull();
  const today = todayLocal();
  const isNew = id === 'new';
  if (isNew && (isDemo() || !canWrite(store))) {
    showToast(t(isDemo() ? 'purchase.demo.readOnly' : 'purchase.noCompany'), { type: 'info' });
    navigate(route);
    return;
  }
  let doc = isNew ? blankDocument(newKind, { company: store.company(), today }) : (store && store.company() ? store.get('documents', id) : null);
  if (!doc) {
    root.append(emptyState({ title: t('purchase.review.missing'), iconName: 'file-minus', actionLabel: t('purchase.review.back'), onAction: () => navigate(route), actionIcon: 'arrow-left' }));
    return;
  }
  const writable = canWrite(store);
  // A receipt that waited from before its items were told apart: the doubtful ones go off before the form reads its amounts.
  if (!isNew && isReceiptInReview(doc)) {
    if (writable) {
      storeReadyItems(store, doc).catch(e => showError(e, 'errors.PURCHASE_SAVE_FAILED'));
      doc = store.get('documents', doc.id);
    } else doc = readyItems(store, doc);
  }
  // An invoice with fuel or another cost of a car opens with the deduction it will be saved with.
  if (!isNew && !isReceiptInReview(doc)) doc = readyItems(store, doc);
  const regions = {};
  let preview = null;
  const vatPayer = store.company().vatMode === 'PAYER';
  const form = createReviewForm(doc, { vatPayer, company: store.company(), pickEnabled: !isNew, onPick: (field) => { if (!preview.startPick(field)) showToast(t('purchase.preview.noText'), { type: 'info' }); } });
  if (!isNew) {
    preview = createPreview(doc, {
      company: store.company(),
      onPicked: (field, text, region) => {
        const value = pickedValue(field, text);
        if (value === null) { showToast(t('purchase.review.pickInvalid', { text }), { type: 'error' }); return; }
        form.setValue(field, value);
        regions[field] = region;
      }
    });
  }

  // The car of fuel and running costs; a purchase typed by hand asks for it as a scanned one does, before anything of it is stored.
  const manual = isNew ? manualCar(doc, form, () => store.company()) : null;
  const car = receiptCarPanel(store, doc, manual ? { writable, view: manual.view, source: manual.source }
    : { writable, view: (d) => ({ ...d, kind: form.values().kind || d.kind, expenseCategory: form.values().category || null }) });
  if (car) form.el.addEventListener('change', car.refresh);

  async function save() {
    if (!writable) { showToast(t('purchase.demo.readOnly'), { type: 'info' }); return; }
    const typed = form.values();
    // Nothing of the receipt counted and no amounts typed by hand: the reason is said, not "the total is missing".
    const now = isNew ? doc : store.get('documents', doc.id) || doc;
    if (isReceiptInReview(now) && receiptItemsAllOff(now) && !amountsEdited(now, typed)) { showToast(t('errors.RECEIPT_ITEMS_ALL_OFF'), { type: 'error' }); return; }
    if (form.showErrors(validateValues(typed, { company: store.company() }))) return;
    // A choice of the car made but not applied counts too.
    if (car?.pending() && !(await car.apply())) return;
    try {
      // A self-billed sale in another currency takes the ECB rate of its tax point; without it the save stops.
      const values = await withSelfBilledRate(doc, typed, (currency, date) => fetchEcbRate(ctx && ctx.transport, currency, date));
      const stored = await saveDocument(store, manual ? manual.opened() : doc, values, { regions, isNew, today });
      const saved = (await settled(stored.id)) || stored;
      showToast(t(inbox ? 'purchase.review.confirmed' : 'purchase.review.saved'), { type: 'success' });
      const next = inbox || isNew ? listOf(saved.kind) : `${route}/${saved.id}`;
      // Paid in cash: the money left the cash book on the document's day.
      if ((inbox || isNew) && saved.paymentMethod === 'CASH' && saved.totals && cmp(amountDue(saved), '0') > 0) {
        const paid = await recordPayment(store, saved, { date: saved.issueDate || today, amount: amountDue(saved), method: 'CASH' }, today);
        showToast(t('purchase.payment.cashBooked'), { type: 'success' });
        navigate(next);
        // A self-billed invoice paid in cash is a sale paid in cash: its receipt is issued by hand in eKasa.
        const payment = paid && (paid.payments || []).at(-1);
        if (payment && ekasaNeeded(paid, payment, store.company())) openEkasaDialog(paid.id, payment.id);
      } else if ((inbox || isNew) && pastDue(saved, today)) askPaid(saved, next);
      else navigate(next);
    } catch (e) {
      showError(e, 'errors.PURCHASE_SAVE_FAILED');
    }
  }

  // Links an invoice and its paid proforma; the invoice as it is now, when they were linked.
  async function settled(id) {
    const pair = await settleAdvances(store, id, { today });
    if (!pair) return null;
    showToast(t('purchase.advance.linked', { proforma: pair.proforma.number || '', invoice: pair.invoice.number || '' }), { type: 'success' });
    return pair.invoice.id === id ? pair.invoice : null;
  }

  async function remove() {
    if (!writable) { showToast(t('purchase.demo.readOnly'), { type: 'info' }); return; }
    if (!(await confirmDialog(t('purchase.review.deleteConfirm'), { danger: true, okLabel: t('common.delete') }))) return;
    try {
      await deleteDocument(store, doc);
      showToast(t('purchase.review.deleted'), { type: 'success' });
      navigate(route);
    } catch (e) {
      showError(e, 'errors.PURCHASE_SAVE_FAILED');
    }
  }

  // Confirmed after its due date: most likely an old bill, paid already.
  function askPaid(saved, next) {
    openPaymentDialog(saved, {
      today,
      date: saved.dueDate,
      lead: t('purchase.payment.pastDue', { date: formatDate(saved.dueDate) }),
      cancelLabel: t('purchase.payment.notYet'),
      onClose: () => navigate(next),
      onSave: async (payment) => {
        try {
          await recordPayment(store, saved, payment, today);
          showToast(t('purchase.payment.saved'), { type: 'success' });
          await settled(saved.id);
          return true;
        } catch (e) {
          showError(e, 'errors.PURCHASE_SAVE_FAILED');
          return false;
        }
      }
    });
  }

  function pay() {
    openPaymentDialog(doc, {
      today,
      onSave: async (payment) => {
        try {
          await recordPayment(store, doc, payment, today);
          showToast(t('purchase.payment.saved'), { type: 'success' });
          await settled(doc.id);
          navigate(`${route}/${doc.id}`);
          return true;
        } catch (e) {
          showError(e, 'errors.PURCHASE_SAVE_FAILED');
          return false;
        }
      }
    });
  }

  const status = isNew ? null : receivedStatus(doc, today);
  const inbox = doc.status === 'TO_PROCESS' && !isNew;
  const title = isNew ? t('purchase.review.newTitle', { kind: t(`document.kind.${doc.kind}`) }) : `${t(`document.kind.${doc.kind}`)} ${doc.number || ''}`.trim();
  const actions = h('div', { class: 'review-actions' },
    h('button', { type: 'button', class: 'btn btn-primary', dataset: { action: 'save' }, disabled: !writable, onclick: save },
      icon('check'), t(inbox ? 'purchase.review.confirm' : 'common.save')),
    !inbox && !isNew && status !== 'PAID' && status !== 'OVERPAID'
      ? h('button', { type: 'button', class: 'btn', dataset: { action: 'pay' }, disabled: !writable, onclick: pay }, icon('banknote'), t('purchase.payment.title')) : null,
    !isNew ? h('button', { type: 'button', class: 'btn btn-ghost', dataset: { action: 'delete' }, disabled: !writable, onclick: remove }, icon('trash-2'), t('common.delete')) : null);

  append(root, [
    h('header', { class: 'view-header' },
      h('div', { class: 'review-title' },
        h('button', { type: 'button', class: 'btn btn-ghost btn-icon', 'aria-label': t('purchase.review.back'), onclick: () => navigate(route) }, icon('arrow-left')),
        h('h1', {}, title), status ? statusBadge(status) : null,
        doc.inbox ? confidenceChip(doc.inbox.confidence, doc.inbox.needsConfirmation) : null)),
    inbox && doc.inbox && doc.inbox.needsConfirmation ? h('p', { class: 'review-notice', role: 'note' }, icon('info'), t('purchase.review.notice')) : null,
    ownSupplier(doc, store.company()) ? h('p', { class: 'review-notice', role: 'note', dataset: { notice: 'own-supplier' } }, icon('triangle-alert'), t('purchase.review.ownSupplier')) : null,
    noDeduction(doc, store.company()) ? h('p', { class: 'review-notice', role: 'note', dataset: { notice: 'no-deduction' } }, icon('info'), t('receipts.reason.RECEIPT_NO_DEDUCTION')) : null,
    inbox ? ekasaNotice(store, doc) : null,
    h('div', { class: `review-grid ${preview ? '' : 'no-preview'}`.trim() }, preview ? preview.el : null,
      h('div', { class: 'review-side' }, isNew ? null : paymentInfo(doc), isNew ? null : advancePanel(doc, { store, today, writable, route }),
        // The items switched on or off change the amounts of the form; what else was typed stays.
        inbox ? receiptReviewPanel(store, doc, { writable, onAmounts: (amounts) => Object.entries(amounts).forEach(([name, value]) => form.setValue(name, value)) }) : null,
        car ? car.el : null,
        isNew ? null : receiptLeftOutBlock(doc), form.el, actions))]);
  refreshIcons(root);
}
