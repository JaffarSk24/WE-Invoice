// The cash receipt (eKasa) of an invoice that was already read. A shop
// that prints the invoice number on the receipt of its payment, or embeds
// the invoice's e-invoice in the receipt file, gives a second file that
// reads as the same invoice. It is no second invoice: it is the payment of
// the first, so it is linked as that payment (receipt id and OKP kept) and
// no document is made from it.
import { parseEkasaQr } from './recognize-qr.js';
import { fold } from './text-scan.js';
import { registerOwner, invoiceNumberOnReceipt, namedDocuments } from './own-receipt.js';
import { cmp, round, sub, sum } from '../../money/index.js';

// Only a document received from a supplier can be paid by a supplier's receipt, never an invoice the company issued.
const RECEIVED_KINDS = ['RECEIVED_INVOICE', 'RECEIVED_ADVANCE_TAX_DOC', 'RECEIVED_PROFORMA'];
// A receipt of the company's own register (its IČO printed) pays an invoice the company issued, never a supplier's.
const SALE_KINDS = ['INVOICE', 'PROFORMA', 'ADVANCE_TAX_DOC', 'DEBIT_NOTE', 'SELF_BILLING'];

const OKP = /\bOKP\b/i;

// A receipt names its register ("Pokladničný doklad", "Prenosná pokladnica", a virtual register) and carries a receipt id or an OKP.
const REGISTER = /pokladnicny doklad|pokladnic/;

/** Whether the text of a file is a cash register receipt: the register named and a receipt id or an OKP. */
export function isReceiptText(text) {
  const t = String(text || '');
  return REGISTER.test(fold(t).replace(/\s+/g, ' ')) && (parseEkasaQr(t) !== null || OKP.test(t));
}

const CARD = /platb\w*\s+(?:platobnou\s+)?kart|kartou|karta\b|\bcard\b|platobn\w+\s+kart/;

/** The form of payment a receipt names: CARD when it says card, else CASH (a register receipt without a card line is a cash sale). */
function paymentMethod(text) {
  return CARD.test(fold(String(text)).replace(/\s+/g, ' ')) ? 'CARD' : 'CASH';
}

const openOf = (d) => sub(d.totals.payable ?? d.totals.gross, sum((d.payments || []).map(x => x.amount)));
const AT_TILL = ['CASH', 'CARD', 'QR_ON_SITE'];

// What the receipt can pay of the invoice: no more than what is still open, after an advance too. A paid one takes no second payment.
function fits(d, total) {
  const t = d.totals || {};
  const payable = t.payable ?? t.gross;
  // A cash or card payment of the same amount that still has no receipt is most likely this one, entered by hand: the user decides.
  if ((d.payments || []).some(x => !x.deleted && AT_TILL.includes(x.method) && !x.ekasaReceiptId && !x.ekasaOkp && cmp(x.amount, total) === 0)) return false;
  if (d.status === 'PAID' || payable == null || cmp(total, '0') <= 0) return false;
  return cmp(total, openOf(d)) <= 0;
}

/**
 * The number of the invoice a register receipt pays, or null: the one
 * printed as such, else the number of a file that reads as the invoice. The
 * QR code puts the id or the serial number of the receipt there, neither is
 * the number of an invoice. One read from "Doklad c." may be either.
 * @returns {{number: string, printed: boolean}|null}
 */
function numberOfInvoice(recognition, text) {
  if (!isReceiptText(text)) return null;
  const printed = invoiceNumberOnReceipt(text);
  if (printed) return { number: printed, printed: true };
  const number = recognition?.fields?.number;
  if (!number || recognition?.sources?.number === 'qr' || parseEkasaQr(number)) return null;
  return { number, printed: false };
}

/**
 * The invoice an Inbox file is the receipt of, and the payment it records.
 * @param {{fields: object}} recognition  what the file was read as
 * @param {string} text  the text layer of the file
 * @param {object[]} documents  the documents read before (kind, number, seller.ico, totals.gross, id)
 * @param {{ico?: string, dic?: string}} [company]  the company; a receipt printing its IČO or DIČ is of its own register and pays only its issued invoices
 * @returns {{documentId: string, payment: {date: string|null, amount: string, method: 'CASH'|'CARD'|'QR_ON_SITE', source: 'CASH'|'MANUAL',
 *   ekasaReceiptId: string|null, ekasaOkp: string|null}}|null} null when the file is not the receipt of one of them
 */
export function receiptOfInvoice(recognition, text, documents, company = null) {
  const f = recognition?.fields || {};
  const named = numberOfInvoice(recognition, text);
  if (!named || !f.total) return null;
  const digits = v => String(v || '').replace(/\D/g, '');
  // The company's own register prints its IČO and DIČ; either one read tells the receipt is its own.
  const same = (a, b) => Boolean(digits(b)) && digits(a) === digits(b);
  // Read with the company known, the text leaves its own ids out of the fields: no seller id read and the company's printed is its own receipt too.
  const joined = String(text).replace(/(\d)[ \t]+(?=\d)/g, '$1');
  const printed = v => Boolean(digits(v)) && new RegExp(`(^|\\D)${digits(v)}(\\D|$)`).test(joined);
  // The register code names its owner for certain; without one the ids on the receipt tell.
  const owner = company?.dic ? registerOwner(recognition.receipt, text) : null;
  const own = owner ? owner === digits(company.dic) : same(f.ico, company?.ico) || same(f.dic, company?.dic) || (!f.ico && !f.dic && (printed(company?.ico) || printed(company?.dic)));
  const sellerIco = d => digits(d.seller && d.seller.ico);
  const sameSeller = d => own || !f.ico || !sellerIco(d) || sellerIco(d) === digits(f.ico);
  const kinds = own ? SALE_KINDS : RECEIVED_KINDS;
  // Only a number printed as that of an invoice may also be the variable symbol of one, and a short one read otherwise
  // (the 452nd receipt of a shop) is an invoice only for the whole amount still open.
  const whole = d => named.printed || String(named.number).length > 5 || cmp(f.total, openOf(d)) === 0;
  const found = namedDocuments(named.number, (documents || []).filter(d => kinds.includes(d.kind) && sameSeller(d)), { symbol: named.printed })
    .filter(d => (d.currency || 'EUR') === 'EUR' && d.totals && fits(d, f.total) && whole(d));
  if (found.length !== 1) return null;
  const qr = parseEkasaQr(text);
  const receiptId = qr?.receiptId || recognition.receipt?.receiptId || null;
  const okp = String(text).match(/\b[0-9A-F]{8}(?:-[0-9A-F]{8}){4}\b/i);
  // A receipt of the own register for an invoice names no form of payment: the invoice does.
  const form = own && !/hotovost/.test(fold(String(text))) && ['CARD', 'QR_ON_SITE'].includes(found[0].paymentMethod) ? found[0].paymentMethod : null;
  const method = form || paymentMethod(text);
  return {
    documentId: found[0].id,
    payment: { date: f.issueDate || null, amount: round(f.total, 2), method, source: method === 'CASH' ? 'CASH' : 'MANUAL', ekasaReceiptId: receiptId, ekasaOkp: okp ? okp[0].toUpperCase() : null }
  };
}

const live = d => d && d.status !== 'CANCELLED' && !d.deletedAt;
const same = (a, b) => Boolean(a) && Boolean(b) && String(a).toUpperCase() === String(b).toUpperCase();

/**
 * A document that already holds this eKasa receipt: a live document read
 * from it (inbox.receiptId or inbox.okp) or a payment that records it.
 * @param {object[]} documents
 * @param {{receiptId?: string|null, okp?: string|null}} key
 * @returns {{documentId: string, paymentId: string|null}|null}
 */
export function findReceiptDuplicate(documents, { receiptId = null, okp = null } = {}) {
  if (!receiptId && !okp) return null;
  for (const d of (documents || []).filter(live)) {
    const inbox = d.inbox || {};
    if (same(inbox.receiptId, receiptId) || same(inbox.okp, okp)) return { documentId: d.id, paymentId: null };
    const p = (d.payments || []).find(x => same(x.ekasaReceiptId, receiptId) || same(x.ekasaOkp, okp));
    if (p) return { documentId: d.id, paymentId: p.id || null };
  }
  return null;
}
