// What the document screens change in the store: save a draft, issue it
// (number from the series, snapshots, totals), convert, copy, delete a
// document (an issued one frees its number when it was the last of its
// series), record and remove payments (the stored status follows them, as
// on the payments screen, and a sent document is sent again once nothing
// is paid), move a status, unlock a locked
// document with an audit entry. Each function takes the store, so tests
// run them over a memory store; the screens add the toasts. Other
// packages hear about it through events:
//   stock:document-issued { documentId }   after a document is issued
import { issueDocument, canTransition, canEdit, releaseNumber, contactSnapshot, localDate, statusAfterPayments, makePayment, signedPaymentAmount } from '@we-invoice/core';
import { resolveSeries, withSeries, takenNumbers } from '../documents/series.js';
import { assertPeriodOpen } from '../documents/period-guard.js';
import { beforeIssue } from '../documents/before-issue.js';
import { emit as busEmit } from '../../events.js';
import { cashVoucherForPayment, cancelPaymentVoucher } from '../money/cash/payment-cash.js';

const STRIP = ['id', 'createdAt', 'updatedAt', 'deleted'];

function fieldsOf(doc) {
  const fields = { ...doc };
  STRIP.forEach(k => { if (k !== 'id') delete fields[k]; });
  return fields;
}

function patchOf(doc) {
  const patch = { ...doc };
  STRIP.forEach(k => delete patch[k]);
  return patch;
}

// entity names the record kind as the change log does (AUDITED_COLLECTIONS).
export async function audit(store, action, entityId, extra = {}) {
  try {
    await store.insert('auditLog', { at: new Date().toISOString(), actor: null, device: null, action, entity: 'Document', entityId, changes: [], reason: null, ...extra });
  } catch (e) {
    console.error(`Audit entry ${action} for ${entityId} could not be written`, e);
  }
}

/**
 * Inserts a new draft or updates a stored one; returns the stored record.
 * A change that touches a closed VAT period is refused (TAX_PERIOD_CLOSED).
 */
export async function saveDocument(store, doc) {
  const before = store.get('documents', doc.id);
  assertPeriodOpen(before, doc, store.company());
  if (before) return store.update('documents', doc.id, patchOf(doc));
  return store.insert('documents', fieldsOf(doc));
}

/**
 * Issues a draft (the Issue button). Missing particulars come back as
 * CoreError DOCUMENT_INCOMPLETE with details.missing, nothing is stored;
 * so does a check of before-issue.js that refuses. `latest` gives the
 * draft again after the checks (the editor saves what was typed meanwhile).
 * The buyer snapshot is taken again from the contact card so the issued
 * document carries the client as it is today.
 * @returns {Promise<object>} the issued document
 */
export async function issueDraft(store, draft, { emit = busEmit, now = new Date().toISOString(), today = localDate(now), latest = null } = {}) {
  // Numbers a check of before-issue.js reports as already used elsewhere are skipped.
  const outside = await beforeIssue(store, { kind: draft.kind });
  // The checks may take a few seconds: the draft as it is now, with what was typed meanwhile, is issued.
  if (latest) draft = await latest();
  // Issued meanwhile (on another screen or device, or by a second press): the issued one wins, no second number.
  const current = draft.id ? store.get('documents', draft.id) : null;
  if (current && current.status !== 'DRAFT') return current;
  const company = store.company();
  const contact = draft.contactId ? store.get('contacts', draft.contactId) : null;
  const { series, created } = resolveSeries(company, draft.kind, draft.seriesId);
  const prepared = { ...draft, seller: null, buyer: contact ? contactSnapshot(contact) : draft.buyer };
  const taken = [...takenNumbers(store.list('documents'), series.id), ...outside];
  const result = issueDocument(prepared, { company, contact, series, taken, after: outside, now, today });
  // The document first: should the series fail to save, the number is
  // still taken and the next issue skips it, so no number is used twice.
  const stored = await saveDocument(store, result.document);
  await store.updateCompany({ series: withSeries(company, created ? { ...result.series, isDefault: true } : result.series) });
  await audit(store, 'ISSUE', stored.id);
  emit('stock:document-issued', { documentId: stored.id });
  return stored;
}

/** Stores a converted or copied draft. */
export async function createDraft(store, draft) {
  return store.insert('documents', fieldsOf(draft));
}

/**
 * Moves a document to the recycle bin. An issued one may go too, unless it
 * was sent as an e-invoice, is locked after an export to the accountant or
 * lies in a closed VAT period; when its number was the last its series
 * gave, the counter steps back and the next document gets that number.
 */
export async function deleteDocument(store, id) {
  const doc = store.get('documents', id);
  if (!doc) return null;
  if (doc.status !== 'DRAFT') {
    const check = canEdit(doc);
    if (!check.editable && check.reason !== 'DOCUMENT_CANCELLED') {
      const error = new Error(`Document cannot be deleted: ${check.reason}`);
      error.code = check.reason;
      throw error;
    }
    assertPeriodOpen(doc, null, store.company());
  }
  const removed = await store.remove('documents', id);
  if (doc.number && doc.seriesId) {
    const company = store.company();
    const series = ((company && company.series) || []).find(s => s.id === doc.seriesId);
    const released = releaseNumber(series, doc, store.list('documents', { includeDeleted: true }));
    if (released) await store.updateCompany({ series: withSeries(company, released) });
  }
  return removed;
}

/** Deletes a draft: kept for the editor's draft button. */
export const deleteDraft = deleteDocument;

/**
 * Records a payment on a document in its currency and in its sign (a
 * refund of a credit note is negative, however it was typed: core
 * makePayment); a cash payment also gets its voucher in the cash book
 * (entry.voucher, not stored on it).
 * @param {{date: string, amount: string, method: string, note?: string, ekasaReceiptId?: string, ekasaOkp?: string}} payment
 */
export async function addPayment(store, docId, payment) {
  const doc = store.get('documents', docId);
  const entry = makePayment(doc, {
    id: payment.id, date: payment.date, amount: payment.amount, currency: doc.currency || 'EUR', method: payment.method,
    source: payment.method === 'CASH' ? 'CASH' : 'MANUAL', ekasaReceiptId: payment.ekasaReceiptId || null, ekasaOkp: payment.ekasaOkp || null, note: payment.note || null
  });
  await store.update('documents', docId, withPayments(store, doc, [...(doc.payments || []), entry]));
  const cash = await cashVoucherForPayment(store, docId, entry.id);
  return cash ? { ...entry, source: 'CASH', cashBookId: cash.book.id, voucher: cash.voucher } : entry;
}

export async function updatePayment(store, docId, paymentId, patch) {
  const doc = store.get('documents', docId);
  const fields = 'amount' in patch ? { ...patch, amount: signedPaymentAmount(doc, patch.amount) } : patch;
  const payments = (doc.payments || []).map(p => (p.id === paymentId ? { ...p, ...fields } : p));
  return store.update('documents', docId, withPayments(store, doc, payments));
}

export async function removePayment(store, docId, paymentId) {
  const doc = store.get('documents', docId);
  await cancelPaymentVoucher(store, docId, paymentId);
  return store.update('documents', docId, withPayments(store, doc, (doc.payments || []).filter(p => p.id !== paymentId)));
}

// The patch of new payments with the status they give (PAID, PARTIALLY_PAID,
// OVERPAID or back), so the stored status, the register of the accountant
// export and the reminders read the same as the screens. With nothing paid
// any more, a document that was sent is sent again rather than issued
// (core statusAfterPayments reads the change log for a status set by hand).
function withPayments(store, doc, payments) {
  return { payments, status: statusAfterPayments({ ...doc, payments }, store.list('auditLog')) };
}

/** Moves a document to a status the user may choose (accepted, rejected, sent, cancelled...). */
export async function setStatus(store, docId, status) {
  const doc = store.get('documents', docId);
  if (!canTransition(doc.kind, doc.status, status)) {
    const error = new Error(`${doc.kind} cannot move from ${doc.status} to ${status}`);
    error.code = 'STATUS_TRANSITION_INVALID';
    throw error;
  }
  const updated = await store.update('documents', docId, { status });
  if (status === 'CANCELLED') await audit(store, 'UPDATE', docId, { changes: [{ field: 'status', from: doc.status, to: status }] });
  return updated;
}

/** Unlocks a locked document after the user confirmed why (02-architecture.md § 2.4.3). */
export async function unlockDocument(store, docId, reason) {
  const doc = store.get('documents', docId);
  const updated = await store.update('documents', docId, { lockedAt: null });
  await audit(store, 'UNLOCK', docId, { reason: reason || null, changes: [{ field: 'lockedAt', from: doc.lockedAt, to: null }] });
  return updated;
}
