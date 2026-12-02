// Recording payments in documents (document.payments) as pure functions:
// the caller stores the patches. A payment carries the sign of the
// document's payable amount (payments/sign.js), so a credit note refund
// lowers what is due the same way as an invoice payment. The stored status follows the
// payment state (PAID, PARTIALLY_PAID, OVERPAID); drafts, cancelled and
// booked documents keep theirs. Once nothing is paid any more, a document
// goes back to issued (received: processed), or to sent when it went out:
// every path that removes a payment (the card, the cash book, the payments
// screen, a bank match or an offset undone) passes the change log, so they
// all give the same status. Confirming a bank match writes a payment
// per allocation and marks the transaction; undoing it removes exactly
// the payments that point at the transaction.
import { paymentState } from '../index.js';
import { signedPaymentAmount } from '../sign.js';
import { allowedStatuses, isReceived } from '../../documents/kinds.js';
import { abs, round } from '../../money/index.js';
import { uuidv7 } from '../../ids/index.js';
import { CoreError } from '../../errors.js';
import { PAYMENT_METHODS, PAYMENT_SOURCES } from '../../schema/enums.js';

const KEEP = new Set(['DRAFT', 'CANCELLED', 'BOOKED']);
const PAID_STATUSES = new Set(['PAID', 'PARTIALLY_PAID', 'OVERPAID', 'OVERDUE']);
const BY_STATE = { PAID: 'PAID', OVERPAID: 'OVERPAID', PARTIAL: 'PARTIALLY_PAID' };

/**
 * Whether a document went out: a send logged as done, Peppol, or a "sent"
 * status in the change log (the recorder keeps every status change with
 * its values), as the ribbon of the card reads it.
 * @param {object} document
 * @param {object[]} [auditLog]  the change log entries (auditLog collection)
 */
export function wasSent(document, auditLog = []) {
  if ((document.sendLog || []).some(e => e.result === 'OK' || e.result === 'SENT') || (document.peppol && document.peppol.sentAt)) return true;
  return (auditLog || []).some(e => e.entityId === document.id && (e.changes || []).some(c => c.field === 'status' && c.to === 'SENT'));
}

// The status of a document with nothing paid any more.
function unpaidStatus(document, auditLog) {
  if (isReceived(document.kind)) return 'PROCESSED';
  return allowedStatuses(document.kind).includes('SENT') && wasSent(document, auditLog) ? 'SENT' : 'ISSUED';
}

/**
 * Status to store after the payments of a document changed.
 * @param {object} document  with its new payments
 * @param {object[]} [auditLog]  the change log, to tell a document marked sent by hand
 */
export function statusAfterPayments(document, auditLog = []) {
  const current = document.status || 'DRAFT';
  if (KEEP.has(current)) return current;
  const target = BY_STATE[paymentState(document)];
  if (target && allowedStatuses(document.kind).includes(target)) return target;
  if (!target && PAID_STATUSES.has(current)) return unpaidStatus(document, auditLog);
  return current;
}

/**
 * A payment record (schema PAYMENT) in the sign of the document.
 * @param {object} document
 * @param {{date: string, amount: string, method?: string, source?: string, currency?: string, bankTxId?: string|null,
 *   cashBookId?: string|null, ekasaReceiptId?: string|null, ekasaOkp?: string|null, note?: string|null, id?: string}} input
 */
export function makePayment(document, input) {
  const method = input.method || 'TRANSFER';
  const source = input.source || 'MANUAL';
  if (!PAYMENT_METHODS.includes(method)) throw new CoreError('BANK_PAYMENT_METHOD_INVALID', `unknown method ${method}`);
  if (!PAYMENT_SOURCES.includes(source)) throw new CoreError('BANK_PAYMENT_SOURCE_INVALID', `unknown source ${source}`);
  if (!input.date) throw new CoreError('DATE_INVALID', 'a payment needs a date');
  if (round(abs(input.amount), 2) === '0.00') throw new CoreError('AMOUNT_INVALID', 'a payment needs an amount');
  return {
    id: input.id || uuidv7(),
    date: input.date,
    amount: signedPaymentAmount(document, input.amount),
    currency: input.currency || document.currency || 'EUR',
    method,
    source,
    bankTxId: input.bankTxId ?? null,
    cashBookId: input.cashBookId ?? null,
    ekasaReceiptId: input.ekasaReceiptId ?? null,
    ekasaOkp: input.ekasaOkp ?? null,
    note: input.note ?? null
  };
}

/** The patch that adds a payment to a document. @returns {{payments: object[], status: string}} */
export function addPayment(document, payment) {
  if (payment.currency && document.currency && payment.currency !== document.currency) {
    throw new CoreError('BANK_PAYMENT_CURRENCY_MISMATCH', `${payment.currency} payment on a ${document.currency} document`);
  }
  const payments = [...(document.payments || []), payment];
  return { payments, status: statusAfterPayments({ ...document, payments }) };
}

/**
 * The patch that replaces one payment, edited by the user, keeping its id
 * and place. input is what makePayment takes.
 */
export function replacePayment(document, paymentId, input) {
  const old = (document.payments || []).find(p => p.id === paymentId);
  if (!old) throw new CoreError('BANK_PAYMENT_NOT_FOUND', `payment ${paymentId} not found`);
  const next = makePayment(document, { ...input, id: paymentId, currency: input.currency || old.currency });
  if (next.currency && document.currency && next.currency !== document.currency) {
    throw new CoreError('BANK_PAYMENT_CURRENCY_MISMATCH', `${next.currency} payment on a ${document.currency} document`);
  }
  const payments = document.payments.map(p => (p.id === paymentId ? next : p));
  return { payments, status: statusAfterPayments({ ...document, payments }) };
}

/** The patch that removes payments matching a predicate; auditLog as statusAfterPayments takes it. */
export function removePayments(document, predicate, auditLog = []) {
  const payments = (document.payments || []).filter(p => !predicate(p));
  return { payments, status: statusAfterPayments({ ...document, payments }, auditLog) };
}

/**
 * Confirms a match: one payment per allocation, dated by the transaction.
 * @param {object} tx  stored bankTransactions record (with id)
 * @param {{allocations: Array<{docId: string, amount: string}>, confidence: number}} proposal
 * @param {object[]} documents
 * @returns {{documents: Array<{id: string, patch: object}>, tx: {matched: object, allocations: object[]}}}
 */
export function applyMatch(tx, proposal, documents, { newId = uuidv7 } = {}) {
  if (!tx || !tx.id) throw new CoreError('BANK_TX_NOT_STORED', 'only a stored transaction can be matched');
  const byId = new Map(documents.map(d => [d.id, d]));
  const patches = proposal.allocations.map(a => {
    const doc = byId.get(a.docId);
    if (!doc) throw new CoreError('BANK_DOCUMENT_NOT_FOUND', `document ${a.docId} not found`);
    // A payment the user recorded by hand: the movement confirms it and
    // gives it the date the money really moved; no second payment.
    if (a.paymentId) {
      if (!(doc.payments || []).some(p => p.id === a.paymentId)) throw new CoreError('BANK_PAYMENT_NOT_FOUND', `payment ${a.paymentId} not found`);
      const payments = doc.payments.map(p => (p.id === a.paymentId ? { ...p, bankTxId: tx.id, date: tx.date } : p));
      return { id: doc.id, patch: { payments, status: statusAfterPayments({ ...doc, payments }) } };
    }
    const payment = makePayment(doc, {
      id: newId(), date: tx.date, amount: a.amount, currency: tx.currency, method: 'TRANSFER', source: 'BANK_IMPORT', bankTxId: tx.id
    });
    return { id: doc.id, patch: addPayment(doc, payment) };
  });
  return {
    documents: patches,
    tx: {
      matched: { docId: proposal.allocations[0].docId, confidence: proposal.confidence, confirmed: true },
      allocations: proposal.allocations.map(a => (a.paymentId ? { docId: a.docId, amount: a.amount, paymentId: a.paymentId } : { docId: a.docId, amount: a.amount }))
    }
  };
}

/**
 * Undoes a confirmed match: removes the payments the transaction created
 * from every document; a payment recorded by hand that it confirmed stays,
 * only no longer tied to the movement. auditLog as statusAfterPayments takes it.
 */
export function unapplyMatch(tx, documents, auditLog = []) {
  const patches = documents
    .filter(d => (d.payments || []).some(p => p.bankTxId === tx.id))
    .map(d => {
      const kept = (d.payments || []).filter(p => !(p.bankTxId === tx.id && p.source === 'BANK_IMPORT'))
        .map(p => (p.bankTxId === tx.id ? { ...p, bankTxId: null } : p));
      return { id: d.id, patch: { payments: kept, status: statusAfterPayments({ ...d, payments: kept }, auditLog) } };
    });
  return { documents: patches, tx: { matched: null, allocations: [] } };
}
