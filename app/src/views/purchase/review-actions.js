// What the buttons of the review do with the store: confirm a document
// from the Inbox (and teach its supplier), save changes, record a payment,
// delete. Each returns the saved document; errors go to the caller. A
// change that touches a closed VAT period is refused (TAX_PERIOD_CLOSED);
// a document still waiting in the Inbox does not count as booked yet.
import { draftFromRecognition, emptyRecognition, pickFieldValue } from '@we-invoice/core';
import { applyValues } from './review-values.js';
import { rememberSupplier } from './supplier.js';
import { withPayment, receivedStatus } from './data.js';
import { deleteFile } from './file-store.js';
import { cashVoucherForPayment } from '../money/cash/payment-cash.js';
import { archivesFiles } from '../../sync/attachments/retention.js';
import { assertPeriodOpen } from '../documents/period-guard.js';

/** A blank received document of a kind, for typing one in by hand. */
export function blankDocument(kind, { company, today }) {
  const empty = emptyRecognition('MANUAL');
  empty.fields.kind = kind;
  const doc = draftFromRecognition(empty, { company, today });
  doc.inbox = null;
  return doc;
}

/** Saves the form values; a document leaving the Inbox becomes PROCESSED and its supplier is remembered. */
export async function saveDocument(store, opened, values, { regions = {}, isNew = false, today }) {
  const company = store.company();
  // The panels beside the form (payments, the supplier's correcting document) save to the store on their own,
  // so the stored bill, not the copy from the time the screen opened, is the base of the save.
  const doc = (!isNew && store.get('documents', opened.id)) || opened;
  let next = applyValues(doc, values, { company });
  if (next.status === 'TO_PROCESS' || isNew) next.status = 'PROCESSED';
  if (next.inbox) next.inbox = { ...next.inbox, needsConfirmation: false, confirmedAt: new Date().toISOString() };
  assertPeriodOpen(isNew || doc.status === 'TO_PROCESS' ? null : doc, next, company);
  const contact = await rememberSupplier(store, next, {
    category: values.category || undefined, paymentMethod: values.paymentMethod || undefined, regions
  });
  if (contact) next = { ...next, contactId: contact.id, seller: { ...next.seller, contactId: contact.id } };
  if (next.status !== 'BOOKED' && next.status !== 'CANCELLED') next.status = receivedStatus({ ...next, status: 'PROCESSED' }, today);
  if (isNew) {
    const { id, createdAt, updatedAt, ...fields } = next;
    void id; void createdAt; void updatedAt;
    return store.insert('documents', fields);
  }
  const { id, createdAt, updatedAt, ...patch } = next;
  void createdAt; void updatedAt;
  return store.update('documents', id, patch);
}

/** Records a payment; one in cash also gets its expense voucher in the cash book. */
export async function recordPayment(store, doc, payment, today) {
  const next = withPayment(doc, payment, today);
  const saved = await store.update('documents', doc.id, { payments: next.payments, status: next.status });
  const added = next.payments[next.payments.length - 1];
  const cash = await cashVoucherForPayment(store, doc.id, added.id);
  return cash ? store.get('documents', doc.id) : saved;
}

export async function deleteDocument(store, doc) {
  await store.remove('documents', doc.id);
  // A received document in the bin keeps its files for the archive
  // (sync/attachments/retention.js); only an Inbox record drops them.
  if (archivesFiles(doc)) return;
  for (const a of doc.attachments || []) {
    try { await deleteFile(a.id); } catch (e) { console.warn('Inbox file was not removed', e); }
  }
}

/** The value for a field from picked text, or null when it is not a valid value. */
export function pickedValue(field, text) {
  return pickFieldValue(field, text);
}
