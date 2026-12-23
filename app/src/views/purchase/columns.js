// Columns of the purchase lists (Inbox queue, received invoices, receipts)
// for the shared table component, and small cells used by several screens.
import { h } from '../../ui/dom.js';
import { t } from '../../i18n/index.js';
import { formatAmount, sum } from '../../components/decimal.js';
import { formatDate } from '../../components/dates.js';
import { statusBadge } from '../../components/status-badge.js';
import { receiptMarker } from './receipt-review.js';

/** "92 %" chip of the recognition confidence; amber below 0.7. */
export function confidenceChip(confidence, needsConfirmation) {
  if (confidence === null || confidence === undefined) return '';
  const pct = Math.round(confidence * 100);
  const low = needsConfirmation && confidence < 0.7;
  return h('span', { class: `conf-chip ${low ? 'is-low' : ''}`.trim(), title: t(needsConfirmation ? 'purchase.confidence.check' : 'purchase.confidence.structured') },
    t('purchase.confidence.value', { pct }));
}

/** The number of a document; a long one, such as the 34 characters of an eKasa receipt, is shortened on the screen alone. */
export function numberCell(number) {
  return number && number.length > 20 ? h('span', { class: 'number-long', title: number }, number) : number;
}

export function categoryLabel(id) {
  return id ? t(`purchase.category.${id}`) : '';
}

const totalOf = (rows) => {
  const currencies = [...new Set(rows.map(r => r.currency))];
  return currencies.length === 1 ? formatAmount(sum(rows.map(r => r.total)), currencies[0]) : '';
};

/** The chip of a receipt waiting for eKasa, shown instead of its confidence; empty otherwise. */
export function receiptChip(marker) {
  return marker ? h('span', { class: 'conf-chip is-low', dataset: { marker } }, t(`receipts.column.${marker}`)) : '';
}

export function listColumns({ withCategory = true, withDue = true } = {}) {
  return [
    { id: 'supplier', label: t('purchase.col.supplier'), render: r => r.supplier || t('purchase.unknownSupplier'), always: true, sortValue: r => r.supplier },
    { id: 'number', label: t('purchase.col.number'), render: r => numberCell(r.number), sortValue: r => r.number },
    { id: 'issueDate', label: t('purchase.col.issueDate'), render: r => formatDate(r.issueDate), sortValue: r => r.issueDate || '' },
    withDue ? { id: 'dueDate', label: t('purchase.col.dueDate'), render: r => formatDate(r.dueDate), sortValue: r => r.dueDate || '' } : null,
    { id: 'paidDate', label: t('purchase.col.paidDate'), render: r => formatDate(r.paidDate), sortValue: r => r.paidDate || '' },
    withCategory ? { id: 'category', label: t('purchase.col.category'), render: r => categoryLabel(r.category), sortValue: r => categoryLabel(r.category) } : null,
    { id: 'vat', label: t('purchase.col.vat'), align: 'num', hidden: true, render: r => formatAmount(r.vat, r.currency), sortValue: r => Number(r.vat) },
    { id: 'total', label: t('purchase.col.total'), align: 'num', primary: true, render: r => formatAmount(r.total, r.currency), sortValue: r => Number(r.total), total: totalOf },
    { id: 'status', label: t('purchase.col.status'), render: r => statusBadge(r.status, { label: r.settled ? t('purchase.advance.settled') : null }), sortValue: r => r.status }
  ].filter(Boolean);
}

export function inboxColumns() {
  return [
    { id: 'supplier', label: t('purchase.col.supplier'), render: r => r.supplier || t('purchase.unknownSupplier'), always: true, sortValue: r => r.supplier },
    { id: 'kind', label: t('purchase.col.kind'), render: r => t(`document.kind.${r.kind}`), sortValue: r => r.kind },
    { id: 'number', label: t('purchase.col.number'), render: r => numberCell(r.number) },
    { id: 'issueDate', label: t('purchase.col.issueDate'), render: r => formatDate(r.issueDate), sortValue: r => r.issueDate || '' },
    { id: 'confidence', label: t('purchase.col.confidence'), render: r => receiptChip(receiptMarker(r.doc)) || confidenceChip(r.confidence, r.needsConfirmation), sortValue: r => r.confidence ?? 0 },
    { id: 'total', label: t('purchase.col.total'), align: 'num', primary: true, render: r => formatAmount(r.total, r.currency), sortValue: r => Number(r.total) }
  ];
}
