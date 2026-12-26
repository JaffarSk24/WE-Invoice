// The items of a receipt read from eKasa: what surely belongs to the business
// is counted, what is doubtful stays off until the user ticks it (inbox.items,
// packages/core/imports/inbox/receipt-items.js). The draft is made ready with
// what earlier purchases taught, the review shows the list with a
// checkbox per item, and a processed receipt shows what was left out.
import {
  learnFromPurchases, withReceiptItems, setReceiptItem, setAllReceiptItems, setSureReceiptItems,
  receiptPaidTotal, receiptLeftOut, withCarUse, cmp
} from '@we-invoice/core';
import { h } from '../../ui/dom.js';
import { t } from '../../i18n/index.js';
import { showError } from '../../ui/toast.js';
import { formatAmount } from '../../components/decimal.js';

/**
 * The waiting purchase ready for the review: a receipt with its doubtful items off, the lines of a car deducted as the
 * company's answer says. Any other document comes back as it is.
 */
export function readyItems(store, doc) {
  if (!doc || doc.status !== 'TO_PROCESS') return doc;
  const told = doc.kind === 'EXPENSE_RECEIPT' && !doc.inbox?.items ? withReceiptItems(doc, { learned: learnFromPurchases({ documents: store.list('documents') }) }) : doc;
  return withCarUse(told, store.company());
}

const patchOf = (doc) => {
  const { id, createdAt, updatedAt, ...patch } = doc;
  void id; void createdAt; void updatedAt;
  return patch;
};

/** A stored receipt made ready and written, so that every screen sees the same amounts. */
export async function storeReadyItems(store, doc) {
  const ready = readyItems(store, doc);
  return ready === doc ? doc : store.update('documents', doc.id, patchOf(ready));
}

const amountsOf = (doc) => ({ net: doc.totals.net, vat: doc.totals.vat, total: doc.totals.payable ?? doc.totals.gross });

/**
 * The list of the review: a checkbox per item and what is counted, left out and paid. A change is stored at once and
 * only the list is redrawn, so nothing else typed on the screen is lost.
 * @param {{writable: boolean, onAmounts?: (amounts: {net: string, vat: string, total: string}) => void}} options
 * @returns {HTMLElement|null} null for a receipt without items
 */
export function receiptItemsPanel(store, doc, { writable, onAmounts = () => {} }) {
  if (!doc.inbox?.items?.rows?.length) return null;
  const current = () => store.get('documents', doc.id) || doc;
  const money = (value) => formatAmount(value, doc.currency || 'EUR');

  async function change(next) {
    const before = current();
    if (before.status !== 'TO_PROCESS' || !before.inbox?.items) return;
    try {
      const changed = withCarUse(next(before), store.company());
      const saved = store.update('documents', doc.id, patchOf(changed));
      refresh();
      onAmounts(amountsOf(changed));
      await saved;
    } catch (e) {
      showError(e, 'errors.PURCHASE_SAVE_FAILED');
      refresh();
    }
  }

  const rows = doc.inbox.items.rows.map(row => {
    const box = h('input', { type: 'checkbox', dataset: { itemCheck: row.id }, disabled: !writable, onchange: () => change(d => setReceiptItem(d, row.id, box.checked)) });
    const el = h('li', { dataset: { item: row.id } },
      h('label', { class: 'checkbox-label' }, box, h('span', { class: 'receipt-item-name' }, row.name), h('span', { class: 'num' }, money(row.gross))),
      !row.sure && row.reason ? h('div', { class: 'muted small', dataset: { itemReason: row.reason } }, t(`receipts.reason.${row.reason}`)) : null);
    return { id: row.id, el, box };
  });
  const sums = ['counted', 'leftOut', 'paid'].map(name => [name, h('div', { dataset: { sum: name } })]);
  const note = h('p', { class: 'muted small', dataset: { note: 'money' } }, t('receipts.items.money'));
  const bulk = (action, label, set) => h('button', { type: 'button', class: 'btn btn-sm', dataset: { action }, disabled: !writable, onclick: () => change(set) }, label);

  const el = h('div', { class: 'receipt-items', dataset: { block: 'items' } },
    h('h3', {}, t('receipts.items.title')),
    h('p', { class: 'muted small' }, t('receipts.items.hint')),
    h('ul', { class: 'receipt-item-list' }, ...rows.map(r => r.el)),
    h('div', { class: 'receipt-item-sums' }, ...sums.map(([, box]) => box)),
    note,
    h('div', { class: 'receipt-item-actions' },
      bulk('items-all', t('receipts.items.all'), d => setAllReceiptItems(d, true)), bulk('items-sure', t('receipts.items.sure'), setSureReceiptItems)));

  function refresh() {
    // An older receipt on a computer that may not write has its items only in the copy given here.
    const now = writable ? current() : doc;
    const state = new Map((now.inbox?.items?.rows || []).map(r => [r.id, r]));
    for (const row of rows) row.box.checked = Boolean(state.get(row.id)?.on);
    const left = receiptLeftOut(now);
    const values = { counted: now.totals.gross, leftOut: left, paid: receiptPaidTotal(now) };
    for (const [name, box] of sums) box.textContent = t(`receipts.items.${name}`, { amount: money(values[name]) });
    note.hidden = cmp(left, '0') <= 0;
  }

  refresh();
  return el;
}

/** What was left out of a processed receipt, read only; null when everything was counted. */
export function receiptLeftOutBlock(doc) {
  if (!doc || doc.kind !== 'EXPENSE_RECEIPT' || doc.status === 'TO_PROCESS') return null;
  const off = (doc.inbox?.items?.rows || []).filter(r => !r.on);
  if (!off.length) return null;
  const money = (value) => formatAmount(value, doc.currency || 'EUR');
  return h('section', { class: 'card receipt-items', dataset: { panel: 'receipt-left-out' } },
    h('h3', {}, t('receipts.items.leftTitle')),
    h('ul', { class: 'receipt-item-list' }, ...off.map(r => h('li', { dataset: { item: r.id } },
      h('div', { class: 'receipt-item-line' }, h('span', { class: 'receipt-item-name' }, r.name), h('span', { class: 'num' }, money(r.gross)))))),
    h('div', { dataset: { sum: 'left' } }, t('receipts.items.leftSum', { amount: money(receiptLeftOut(doc)) })));
}
