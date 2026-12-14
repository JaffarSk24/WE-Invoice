// Received documents in the store: the Inbox queue (status TO_PROCESS),
// received invoices and credit notes, expense receipts; rows for the
// lists; the status shown (the stored one, or the payment state once the
// document is processed); and in demo mode the demo documents, read-only.
import { paymentStatus, makePayment, expenseCategoryOf } from '@we-invoice/core';
import { getStore, hasStore } from '../../store/index.js';
import { isDemo, demoData } from '../shell/demo-mode.js';
import { todayLocal } from '../../components/dates.js';

export const RECEIVED_KINDS = Object.freeze(['RECEIVED_INVOICE', 'RECEIVED_CREDIT_NOTE', 'RECEIVED_PROFORMA', 'RECEIVED_ADVANCE_TAX_DOC']);
export const EXPENSE_KINDS = Object.freeze(['EXPENSE_RECEIPT']);
export const PURCHASE_KINDS = Object.freeze([...RECEIVED_KINDS, ...EXPENSE_KINDS]);
const STORED = new Set(['TO_PROCESS', 'CANCELLED', 'BOOKED']);

export function storeOrNull() {
  return hasStore() ? getStore() : null;
}

/** Whether the screens may write: a real company is open and writable. */
export function canWrite(store = storeOrNull()) {
  return !isDemo() && Boolean(store && store.company() && !store.readOnly);
}

export function purchaseDocuments(store, kinds = PURCHASE_KINDS) {
  if (!store || !store.company()) return [];
  return store.list('documents').filter(d => kinds.includes(d.kind));
}

/** The Inbox queue, newest first. */
export function inboxQueue(store) {
  return purchaseDocuments(store).filter(d => d.status === 'TO_PROCESS')
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}

/** Processed documents of some kinds, newest issue date first. */
export function processedDocuments(store, kinds) {
  return purchaseDocuments(store, kinds).filter(d => d.status !== 'TO_PROCESS')
    .sort((a, b) => String(b.issueDate || '').localeCompare(String(a.issueDate || '')));
}

/** Status shown for a received document today. */
export function receivedStatus(doc, today = todayLocal()) {
  if (STORED.has(doc.status)) return doc.status;
  if (!doc.totals) return 'PROCESSED';
  const state = paymentStatus(doc, today);
  return { PAID: 'PAID', OVERPAID: 'OVERPAID', PARTIAL: 'PARTIALLY_PAID', OVERDUE: 'OVERDUE' }[state] || 'PROCESSED';
}

/** The date of the latest payment of a document, or null when none was paid. */
export function lastPaymentDate(doc) {
  const dates = (doc.payments || []).map(p => p.date).filter(Boolean).sort();
  return dates.length ? dates[dates.length - 1] : null;
}

// An invoice settled by a paid proforma was paid when the proforma was.
function paidDateOf(doc, byId) {
  const own = lastPaymentDate(doc);
  if (own || !byId) return own;
  const dates = (doc.links || []).filter(l => l.kind === 'ADVANCE_PAID').map(l => byId.get(l.docId)).filter(Boolean).map(lastPaymentDate).filter(Boolean).sort();
  return dates.length ? dates[dates.length - 1] : null;
}

/** Ids of the received proformas some invoice settles. */
export function settledIds(documents) {
  const ids = new Set();
  documents.forEach(d => { if (!d.deleted) (d.links || []).forEach(l => { if (l.kind === 'ADVANCE_PAID') ids.add(l.docId); }); });
  return ids;
}

/** What the rows need to know about advances, from all documents of the company (once per list). */
export function advanceContext(documents) {
  return { byId: new Map(documents.map(d => [d.id, d])), settled: settledIds(documents) };
}

/** A list row; ctx (advanceContext) gives the advance facts. */
export function rowOf(doc, today = todayLocal(), ctx = null) {
  const byId = ctx ? ctx.byId : null;
  return {
    id: doc.id,
    kind: doc.kind,
    number: doc.number || '',
    supplier: (doc.seller && doc.seller.name) || '',
    issueDate: doc.issueDate || null,
    dueDate: doc.dueDate || null,
    paidDate: paidDateOf(doc, byId),
    settled: Boolean(ctx) && doc.kind === 'RECEIVED_PROFORMA' && ctx.settled.has(doc.id),
    total: (doc.totals && doc.totals.payable) || '0.00',
    vat: (doc.totals && doc.totals.vat) || '0.00',
    currency: doc.currency || 'EUR',
    status: receivedStatus(doc, today),
    category: expenseCategoryOf(doc),
    vatDeductionPeriod: doc.vatDeductionPeriod || null,
    confidence: doc.inbox ? doc.inbox.confidence : null,
    needsConfirmation: doc.inbox ? doc.inbox.needsConfirmation : false,
    doc
  };
}

/** Rows of the demo documents of some kinds (the demo has received invoices only). */
export function demoRows(kinds) {
  return demoData().documents.filter(d => kinds.includes(d.kind)).map(d => ({
    id: d.id, kind: d.kind, number: d.number, supplier: d.contactName, issueDate: d.issueDate, dueDate: d.dueDate, paidDate: d.paidDate || null,
    total: d.totalGross, vat: d.totalVat, currency: d.currency, status: d.status, category: null, vatDeductionPeriod: null,
    confidence: null, needsConfirmation: false, doc: null
  }));
}

/** Rows of a list: the store, or the demo. */
export function listRows(kinds, { inbox = false } = {}) {
  if (isDemo()) return inbox ? [] : demoRows(kinds);
  const store = storeOrNull();
  const docs = inbox ? inboxQueue(store) : processedDocuments(store, kinds);
  const today = todayLocal();
  const ctx = advanceContext(store && store.company() ? store.list('documents') : []);
  return docs.map(d => rowOf(d, today, ctx));
}

/** The document with one more payment (in its sign, core makePayment) and its status set from the payments. */
export function withPayment(doc, { date, amount, method, note = null }, today = todayLocal()) {
  const payment = makePayment(doc, { date, amount, currency: doc.currency || 'EUR', method, source: method === 'CASH' ? 'CASH' : 'MANUAL', note });
  const next = { ...doc, payments: [...(doc.payments || []), payment] };
  // A self-billed invoice keeps the status of an issued one; its payments tell whether it is paid.
  if (doc.kind === 'SELF_BILLING') return next;
  const status = doc.status === 'TO_PROCESS' ? 'PROCESSED' : doc.status;
  return { ...next, status: STORED.has(status) && status !== 'TO_PROCESS' ? status : receivedStatus({ ...next, status: 'PROCESSED' }, today) };
}
