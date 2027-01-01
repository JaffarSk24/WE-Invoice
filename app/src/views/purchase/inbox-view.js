// The Inbox screen (03-features.md § 3.11): files come in by drag and
// drop, paste, the file picker or the phone camera, each is read and
// recognised, and waits in the queue ("Na spracovanie") until the user
// checks it. Clicking a row opens the review.
import { h, icon, clear } from '../../ui/dom.js';
import { refreshIcons } from '../../ui/icons.js';
import { t, tIn, ensureLanguage } from '../../i18n/index.js';
import { on } from '../../events.js';
import { showToast, showError } from '../../ui/toast.js';
import { navigate } from '../../router.js';
import { createTable } from '../../components/table.js';
import { emptyState } from '../../components/empty-state.js';
import { todayLocal } from '../../components/dates.js';
import { formatAmount } from '../../components/decimal.js';
import { isDemo } from '../shell/demo-mode.js';
import { createDropZone } from './drop-zone.js';
import { inboxColumns } from './columns.js';
import { listRows, canWrite, storeOrNull, RECEIVED_KINDS, EXPENSE_KINDS } from './data.js';
import { intakeFile } from './intake.js';
import { findReceiptDuplicate, parseEkasaQr } from '@we-invoice/core';
import { openReceiptScanner } from './receipt-scanner.js';
import { retryLookups } from './ekasa-queue.js';
import { beep } from '../../ui/beep.js';
import { docHash } from './routes.js';
import { confirmDialog } from '../../ui/modal.js';

function progressRow(file) {
  const bar = h('progress', { max: '100', value: '0', 'aria-label': file.name });
  const stage = h('span', { class: 'muted' }, t('purchase.progress.reading'));
  const el = h('li', { class: 'inbox-progress-item' }, icon('hourglass'), h('span', { class: 'inbox-progress-name' }, file.name), stage, bar);
  return {
    el,
    update(name, fraction) {
      stage.textContent = t(`purchase.progress.${name}`);
      bar.value = String(Math.round(Math.max(0, Math.min(1, fraction)) * 100));
    }
  };
}

// A receipt of the company itself went onto the payment of its invoice, or found none.
function ownReceiptToast(receipt) {
  if (receipt.linked) {
    showToast(t('purchase.inbox.ownReceiptLinked', { number: receipt.linked.doc.number || '' }), { type: 'success' });
    return;
  }
  const message = ['purchase.inbox.ownReceiptNoPayment', 'purchase.inbox.ownReceiptOtherDay'][receipt.candidates] || 'purchase.inbox.ownReceiptChoose';
  showToast(t(message), { type: 'info', duration: 12000 });
}

// The file is the register receipt of an invoice already read: the user decides whether it is that invoice's payment.
function offerReceiptPayment(found, invoice, { own = false } = {}) {
  const amount = formatAmount(found.payment.amount, invoice.currency || 'EUR');
  return confirmDialog(t(own ? 'purchase.inbox.ownReceiptOffer' : 'purchase.inbox.receiptOfInvoice', { number: invoice.number || '', amount }), { okLabel: t('purchase.inbox.receiptAsPayment') });
}

// The line of a document read without items is booked text: it goes into the accountant's export, so it is in the company's document language.
async function documentLineName(store) {
  const docLang = store.company()?.defaults?.language || 'sk';
  await ensureLanguage(docLang);
  return tIn(docLang, 'purchase.line.default');
}

function duplicateToast(id) {
  showToast(t('receipts.inbox.duplicate'), { type: 'info', duration: 8000, actionLabel: t('receipts.inbox.open'), onAction: () => navigate(docHash('inbox', id)) });
}

/**
 * Reads one file into the Inbox.
 * @returns {Promise<{doc: object|null, failed: boolean, state: string, before?: object, more?: object[]}>} state: what the scanner's list says of it; before: the document that holds a known receipt;
 *   more: the documents of the other receipts in the picture
 */
async function intakeOne(store, file, { transport, progressList, lineName, knownQr = null }) {
  const row = progressRow(file);
  progressList.append(row.el);
  refreshIcons(row.el);
  try {
    const { doc, warnings, receipt, invoicePayment, duplicateOf, more = [] } = await intakeFile(file, {
      store, transport, today: todayLocal(), lineName, onProgress: (stage, f) => row.update(stage, f), offerReceiptPayment, knownQr
    });
    if (duplicateOf) {
      duplicateToast(duplicateOf);
      return { doc: null, failed: false, state: 'known', before: store.get('documents', duplicateOf) };
    }
    if (invoicePayment) {
      showToast(t('purchase.inbox.receiptPaid', { number: invoicePayment.doc?.number || '', amount: formatAmount(invoicePayment.payment.amount, invoicePayment.doc?.currency || 'EUR') }), { type: 'success' });
      return { doc: null, failed: false, state: 'payment' };
    }
    if (receipt) {
      ownReceiptToast(receipt);
      return { doc: null, failed: false, state: receipt.linked ? 'payment' : 'own' };
    }
    // Several receipts in one file: each is a document of its own.
    if (more.length) showToast(t('receipts.inbox.several', { count: more.length + 1 }), { type: 'info', duration: 8000 });
    const waiting = [doc, ...more.map(m => m.doc)].some(d => d.inbox?.ekasaLookup?.state === 'PENDING');
    const all = [...warnings, ...more.flatMap(m => m.warnings)];
    if (all.includes('OWN_EKASA_RECEIPT')) showToast(t('receipts.reason.OWN_EKASA_RECEIPT'), { type: 'info', duration: 12000 });
    if (all.some(w => w !== 'OWN_EKASA_RECEIPT')) showToast(t(waiting ? 'receipts.inbox.ekasaLater' : 'purchase.inbox.ekasaFailed'), { type: 'info' });
    return { doc, failed: false, state: 'read', more: more.map(m => m.doc) };
  } catch (e) {
    showError(e, 'errors.INBOX_READ_FAILED');
    return { doc: null, failed: true, state: 'failed' };
  } finally {
    row.el.remove();
  }
}

function blocked() {
  if (!isDemo() && canWrite()) return false;
  showToast(t(isDemo() ? 'purchase.demo.readOnly' : 'purchase.noCompany'), { type: 'info' });
  return true;
}

export async function handleFiles(files, { transport, progressList }) {
  if (blocked()) return [];
  const store = storeOrNull();
  const lineName = await documentLineName(store);
  const created = [];
  for (const file of files) {
    const { doc } = await intakeOne(store, file, { transport, progressList, lineName });
    if (doc) created.push(doc);
  }
  if (created.length === 1) navigate(docHash('inbox', created[0].id));
  else if (created.length > 1) showToast(t('purchase.inbox.added', { n: created.length }), { type: 'success' });
  return created;
}

/** The camera scanner: every capture is read in turn while scanning goes on. */
export async function scanReceipts({ transport, progressList }) {
  if (blocked()) return null;
  const store = storeOrNull();
  const lineName = await documentLineName(store);
  const counts = { read: 0, waiting: 0, failed: 0 };
  let queue = Promise.resolve();
  let scanner = null;
  const show = () => scanner && scanner.setCounts(counts);
  const isKnown = (code) => {
    const r = parseEkasaQr(code);
    const found = r && findReceiptDuplicate(store.list('documents'), { receiptId: r.receiptId, okp: r.okp || null });
    return found ? store.get('documents', found.documentId) : null;
  };
  const onCapture = (file, { qrText }) => {
    counts.waiting += 1;
    show();
    const entry = scanner.addEntry();
    queue = queue.then(async () => {
      const { doc, failed, state, before, more = [] } = await intakeOne(store, file, { transport, progressList, lineName, knownQr: qrText });
      counts.waiting -= 1;
      if (doc) counts.read += 1 + more.length;
      if (failed) { counts.failed += 1; beep('error'); }
      entry.set(state, doc || before);
      more.forEach(d => scanner.addEntry().set('read', d));
      // Nothing came of it: the same receipt shown again is a new try, no repeat.
      if (failed || state === 'own') scanner.release(qrText);
      show();
    });
  };
  scanner = openReceiptScanner({
    onCapture, isKnown,
    onClose: () => {
      queue.then(() => {
        if (counts.read) showToast(t('purchase.inbox.added', { n: counts.read }), { type: 'success' });
        // Receipts eKasa could not answer are asked again after the batch.
        retryLookups({ store, transport, lineName }).catch(e => console.warn('eKasa queue failed', e));
      });
    }
  });
  return scanner;
}

export function renderInbox(root, ctx) {
  const progressList = h('ul', { class: 'inbox-progress', 'aria-live': 'polite' });
  const drop = createDropZone({
    onFiles: (files) => handleFiles(files, { transport: ctx.transport, progressList }),
    onScan: () => scanReceipts({ transport: ctx.transport, progressList }).catch(e => showError(e))
  });
  const listBox = h('div', { class: 'inbox-queue' });
  root.append(
    h('header', { class: 'view-header' },
      h('div', {}, h('h1', {}, t('nav.inbox')), h('p', { class: 'muted view-subtitle' }, t('purchase.inbox.subtitle')))),
    drop, progressList, listBox);

  const table = createTable({
    key: 'purchase-inbox', columns: inboxColumns(), rows: [],
    onRowClick: (row) => navigate(docHash('inbox', row.id)),
    empty: emptyState({ title: t('purchase.inbox.empty.title'), text: t('purchase.inbox.empty.text'), iconName: 'inbox' })
  });
  listBox.append(h('h2', { class: 'section-title' }, t('purchase.inbox.queue')), table.el);
  const refresh = () => table.setRows(listRows([...RECEIVED_KINDS, ...EXPENSE_KINDS], { inbox: true }));
  refresh();
  refreshIcons(root);
  const off = on('data:changed', ({ collection } = {}) => {
    if (!root.isConnected) { off(); return; }
    if (collection === 'documents' || collection === 'company') refresh();
  });
  return { refresh, clearList: () => clear(listBox) };
}
