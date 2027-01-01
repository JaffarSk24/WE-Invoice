// What the buttons of the review do with the store: confirm a document
// from the Inbox (and teach its supplier), save changes, record a payment,
// delete. Each returns the saved document; errors go to the caller. A
// change that touches a closed VAT period is refused (TAX_PERIOD_CLOSED);
// a document still waiting in the Inbox does not count as booked yet.
// A stored document with payments or advances linked does not switch
// between a received kind and a self-billed invoice: the money went the
// other way (SELF_BILLED_SWITCH_PAID).
import { CoreError, draftFromRecognition, emptyRecognition, pickFieldValue, confirmReceiptItems, dropReceiptItems, receiptItemsAllOff, receiptItemsBelowZero, withCarUse } from '@we-invoice/core';
import { applyValues, amountsEdited, SELF_BILLED } from './review-values.js';
import { readyItems } from './receipt-items.js';
import { asksCar, withoutAsk } from './receipt-car.js';
import { rememberSupplier, rememberCustomer } from './supplier.js';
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

// A receipt of the own register is income: neither confirmed nor paid as an expense.
function refuseOwnReceipt(doc) {
  if (doc.inbox?.ownReceipt) throw new CoreError('OWN_EKASA_RECEIPT', 'a receipt of the own register is income, not an expense');
}

/** Saves the form values; a document leaving the Inbox becomes PROCESSED and its supplier is remembered. */
export async function saveDocument(store, opened, values, { regions = {}, isNew = false, today }) {
  const company = store.company();
  // The panels beside the form (payments, the supplier's correcting document) save to the store on their own,
  // so the stored bill, not the copy from the time the screen opened, is the base of the save.
  const stored = (!isNew && store.get('documents', opened.id)) || opened;
  // A receipt leaving the Inbox counts the items that are on: one not made ready yet is made ready now.
  const doc = isNew ? stored : readyItems(store, stored);
  // Form values made before that hold the whole amounts: they follow the items, they were not typed by hand.
  const typed = doc !== stored && !amountsEdited(stored, values)
    ? { ...values, net: doc.totals.net, vat: doc.totals.vat, total: doc.totals.payable ?? doc.totals.gross } : values;
  const byHand = Boolean(doc.inbox?.items) && amountsEdited(doc, typed);
  const confirming = isNew || doc.status === 'TO_PROCESS';
  if (confirming) refuseOwnReceipt(doc);
  // All off and no total typed by hand: there is nothing to count.
  if (confirming && receiptItemsAllOff(doc) && !(byHand && /[1-9]/.test(String(typed.total)))) throw new CoreError('RECEIPT_ITEMS_ALL_OFF', 'no item of the receipt is counted');
  if (confirming && !byHand && receiptItemsBelowZero(doc)) throw new CoreError('RECEIPT_ITEMS_BELOW_ZERO', 'a discount is larger than the items counted');
  const switched = (doc.kind === SELF_BILLED) !== (typed.kind === SELF_BILLED);
  const advance = (d) => (d.links || []).some(l => l.kind === 'ADVANCE_PAID' && (d === doc || l.docId === doc.id));
  const linked = (doc.payments || []).length || advance(doc) || store.list('documents').some(d => !d.deleted && d.id !== doc.id && advance(d));
  if (!isNew && switched && linked) throw new CoreError('SELF_BILLED_SWITCH_PAID', 'remove the payments and advances before the kind changes sides');
  let next = applyValues(doc, typed, { company });
  // Amounts typed by hand are what was paid and counted: the items no longer say it.
  if (next.inbox?.items && byHand) next = dropReceiptItems(next);
  else if (next.inbox?.items && confirming) next = confirmReceiptItems(next, new Date().toISOString());
  // Lines rebuilt from typed amounts take the car's deduction again; a purchase with fuel is not confirmed before the car is told.
  next = withCarUse(next, company);
  if (asksCar(next, company)) throw new CoreError('RECEIPT_CAR_ASK', 'how the car is used is not told');
  if (next.status === 'TO_PROCESS' || isNew) next.status = 'PROCESSED';
  if (next.inbox) next.inbox = { ...withoutAsk(next.inbox), needsConfirmation: false, confirmedAt: new Date().toISOString() };
  assertPeriodOpen(confirming ? null : doc, next, company);
  if (next.kind === SELF_BILLED) return saveSelfBilled(store, next, isNew);
  const contact = await rememberSupplier(store, next, {
    category: typed.category || undefined, paymentMethod: typed.paymentMethod || undefined, regions
  });
  if (contact) next = { ...next, contactId: contact.id, seller: { ...next.seller, contactId: contact.id } };
  if (next.status !== 'BOOKED' && next.status !== 'CANCELLED') next.status = receivedStatus({ ...next, status: 'PROCESSED' }, today);
  if (isNew) {
    const { id, createdAt, updatedAt, ...fields } = next;
    void id; void createdAt; void updatedAt;
    return store.insert('documents', fields);
  }
  return store.update('documents', next.id, storedPatch(next));
}

// The form edits no files: they stay as stored now, for the PDF of eKasa may have taken the place of a camera frame since the document was read.
function storedPatch(next) {
  const { id, createdAt, updatedAt, attachments, ...patch } = next;
  void id; void createdAt; void updatedAt; void attachments;
  return patch;
}

// A self-billed invoice is a sale made out by the customer: its status is
// the one of an issued invoice (paid or overdue follow from its payments),
// its number the customer's, and the customer is remembered as a contact.
async function saveSelfBilled(store, next, isNew) {
  const contact = await rememberCustomer(store, next);
  const doc = { ...next, seriesId: null, status: next.status === 'CANCELLED' ? 'CANCELLED' : 'ISSUED',
    ...(contact ? { contactId: contact.id, buyer: { ...next.buyer, contactId: contact.id } } : {}) };
  if (!isNew) return store.update('documents', doc.id, storedPatch(doc));
  const { id, createdAt, updatedAt, ...fields } = doc;
  void id; void createdAt; void updatedAt;
  return store.insert('documents', fields);
}

/** Records a payment; one in cash also gets its expense voucher in the cash book. */
export async function recordPayment(store, doc, payment, today) {
  refuseOwnReceipt(doc);
  const next = withPayment(doc, payment, today);
  const saved = await store.update('documents', doc.id, { payments: next.payments, status: next.status });
  const added = next.payments[next.payments.length - 1];
  const cash = await cashVoucherForPayment(store, doc.id, added.id);
  return cash ? store.get('documents', doc.id) : saved;
}

export async function deleteDocument(store, opened) {
  // Its files as stored now, not as the screen was opened with.
  const doc = store.get('documents', opened.id) || opened;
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
