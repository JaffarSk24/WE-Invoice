// A receipt the company issued itself in VRP2 (or another eKasa cash
// register) for a cash, card or on-site QR payment of its own invoice or
// sale, brought back as the PDF VRP2 prints. The receipt ID is in its QR
// code and text, the OKP in its text; the amount, the time and the seller
// come from the public receipt check (gateway). The receipt belongs to the
// payment it confirms: an eKasa payment of an issued document for the same
// amount, around the same day, with no receipt yet. Several such payments
// are a choice for the user; none, a message.
import { round, abs, cmp } from '../money/index.js';
import { diffDays } from '../documents/dates.js';
import { namedDocuments } from '../imports/inbox/own-receipt.js';

export const EKASA_PAYMENT_METHODS = Object.freeze(['CASH', 'CARD', 'QR_ON_SITE']);
const SALE_KINDS = ['INVOICE', 'PROFORMA', 'ADVANCE_TAX_DOC', 'DEBIT_NOTE', 'SELF_BILLING', 'SALES_RECEIPT'];
const CLOSED = ['DRAFT', 'CANCELLED'];
// VRP2 receipts start with V-, online cash registers with O-; then 32 hex digits.
const RECEIPT_ID = /\b([OV]-[0-9A-F]{32})\b/i;
const OKP = /\b([0-9a-f]{8}(?:-[0-9a-f]{8}){4})\b/i;
// How far from the payment day a receipt may be issued and still belong to it.
const MAX_DAYS = 7;

const equal = (a, b) => Boolean(a) && Boolean(b) && String(a).toUpperCase() === String(b).toUpperCase();
const digits = (s) => String(s || '').replace(/\D/g, '');

/**
 * The receipt ID and OKP of a receipt from its QR codes and text.
 * @param {{qr?: string[], text?: string}} found
 * @returns {{receiptId: string, okp: string|null}|null}
 */
export function receiptIdentity({ qr = [], text = '' } = {}) {
  const fromQr = qr.map(q => RECEIPT_ID.exec(String(q || ''))).find(Boolean);
  const labeled = /ID\s*dokladu\s*:?\s*([OV]-[0-9A-F]{32})/i.exec(text);
  const any = RECEIPT_ID.exec(text);
  const id = (fromQr && fromQr[1]) || (labeled && labeled[1]) || (any && any[1]);
  if (!id) return null;
  const okpLabeled = /OKP\s*:?\s*([0-9a-f]{8}(?:-[0-9a-f]{8}){4})/i.exec(text);
  const okp = okpLabeled ? okpLabeled[1] : (OKP.exec(text) || [])[1] || null;
  return { receiptId: id.toUpperCase(), okp: okp ? okp.toLowerCase() : null };
}

/** True when the receipt was issued by the company itself (its IČO or DIČ). */
export function isOwnReceipt(receipt, company) {
  const seller = receipt?.seller || {};
  const ico = digits(company?.ico);
  const dic = digits(company?.dic);
  return Boolean((ico && digits(seller.ico) === ico) || (dic && digits(seller.dic) === dic));
}

// "2026-11-03T13:29:13.000Z" as the local calendar day in Bratislava.
function localDay(iso) {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Bratislava', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

/**
 * Payments a receipt may confirm, nearest day first: [{doc, payment, days}].
 * @param {{receiptId: string, issuedAt?: string, totals?: {total: string}, invoiceNumber?: string|null}} receipt
 *   invoiceNumber: the invoice the receipt names; only its payments count then, never those of another for the same amount
 * @param {{anyDay?: boolean}} [options]  anyDay: payments far from the day of the receipt too, to ask the user about, never to tie it on its own
 */
export function paymentsForReceipt(receipt, documents, { anyDay = false } = {}) {
  const day = localDay(receipt.issuedAt);
  const total = receipt.totals && receipt.totals.total != null ? round(receipt.totals.total, 2) : null;
  const out = [];
  const issued = (documents || []).filter(doc => doc && !doc.deleted && !CLOSED.includes(doc.status) && SALE_KINDS.includes(doc.kind));
  // Without the day of the receipt only the invoice it names tells its payment: an equal amount alone may be years old.
  if (!day && !receipt.invoiceNumber) return [];
  for (const doc of receipt.invoiceNumber ? namedDocuments(receipt.invoiceNumber, issued) : issued) {
    for (const payment of doc.payments || []) {
      if (!payment || payment.deleted || !EKASA_PAYMENT_METHODS.includes(payment.method)) continue;
      // A payment that carries a receipt (by id, an offline one by OKP) takes no other.
      const same = equal(payment.ekasaReceiptId, receipt.receiptId) || equal(payment.ekasaOkp, receipt.okp);
      if ((payment.ekasaReceiptId || payment.ekasaOkp) && !same) continue;
      if ((payment.currency || doc.currency || 'EUR') !== 'EUR') continue;
      if (total !== null && cmp(abs(round(payment.amount, 2)), total) !== 0) continue;
      const days = day && payment.date ? Math.abs(diffDays(payment.date, day)) : 0;
      // Money given back long ago is not the payment this receipt is for.
      if (days > MAX_DAYS && (!anyDay || cmp(payment.amount, '0') < 0)) continue;
      out.push({ doc, payment, days, same });
    }
  }
  return out.sort((a, b) => Number(b.same) - Number(a.same) || a.days - b.days || String(a.doc.number || '').localeCompare(String(b.doc.number || '')));
}

/**
 * The one payment a receipt confirms, when the choice is clear: the payment
 * that already carries it, else the only candidate, else the only one on
 * the receipt's own day.
 */
export function paymentForReceipt(receipt, documents) {
  const list = paymentsForReceipt(receipt, documents);
  if (!list.length) return null;
  if (list[0].same) return list[0];
  if (list.length === 1) return list[0];
  const sameDay = list.filter(c => c.days === 0);
  return sameDay.length === 1 ? sameDay[0] : null;
}

/** The document with the receipt written on one of its payments. */
export function withEkasaReceipt(doc, paymentId, { receiptId, okp = null }) {
  return { ...doc, payments: (doc.payments || []).map(p => (p.id === paymentId ? { ...p, ekasaReceiptId: receiptId || null, ekasaOkp: okp || null } : p)) };
}

/** Problems of a receipt against a payment it is about to be written on: codes for the user. */
export function receiptMismatch(receipt, payment) {
  const problems = [];
  const total = receipt?.totals?.total;
  if (total != null && cmp(abs(round(payment.amount, 2)), round(total, 2)) !== 0) problems.push('EKASA_RECEIPT_AMOUNT');
  const day = localDay(receipt?.issuedAt);
  if (day && payment.date && Math.abs(diffDays(payment.date, day)) > MAX_DAYS) problems.push('EKASA_RECEIPT_DATE');
  return problems;
}

