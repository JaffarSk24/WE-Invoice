// The cash receipt (eKasa) of an invoice that was already read. A shop
// that prints the invoice number on the receipt of its payment, or embeds
// the invoice's e-invoice in the receipt file, gives a second file that
// reads as the same invoice. It is no second invoice: it is the payment of
// the first, so it is linked as that payment (receipt id and OKP kept) and
// no document is made from it.
import { parseEkasaQr } from './recognize-qr.js';
import { fold } from './text-scan.js';
import { cmp, sub, sum } from '../../money/index.js';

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

// What the receipt can pay of the invoice: the payable, or no more than what is still open.
function fits(d, total) {
  const t = d.totals || {};
  const payable = t.payable ?? t.gross;
  if (payable == null || cmp(total, '0') <= 0) return false;
  if (cmp(total, payable) === 0 || cmp(total, t.gross) === 0) return true;
  const open = sub(payable, sum((d.payments || []).map(x => x.amount)));
  return cmp(total, open) <= 0;
}

/**
 * The invoice an Inbox file is the receipt of, and the payment it records.
 * @param {{fields: object}} recognition  what the file was read as
 * @param {string} text  the text layer of the file
 * @param {object[]} documents  the documents read before (kind, number, seller.ico, totals.gross, id)
 * @param {{ico?: string, dic?: string}} [company]  the company; a receipt printing its IČO or DIČ is of its own register and pays only its issued invoices
 * @returns {{documentId: string, payment: {date: string|null, amount: string, method: 'CASH'|'CARD', source: 'CASH'|'MANUAL',
 *   ekasaReceiptId: string|null, ekasaOkp: string|null}}|null} null when the file is not the receipt of one of them
 */
export function receiptOfInvoice(recognition, text, documents, company = null) {
  const f = recognition?.fields || {};
  if (!f.number || !f.total || !isReceiptText(text)) return null;
  const digits = v => String(v || '').replace(/\D/g, '');
  // The company's own register prints its IČO and DIČ; either one read tells the receipt is its own.
  const same = (a, b) => Boolean(digits(b)) && digits(a) === digits(b);
  // Read with the company known, the text leaves its own ids out of the fields: no seller id read and the company's printed is its own receipt too.
  const joined = String(text).replace(/(\d)[ \t]+(?=\d)/g, '$1');
  const printed = v => Boolean(digits(v)) && new RegExp(`(^|\\D)${digits(v)}(\\D|$)`).test(joined);
  const own = same(f.ico, company?.ico) || same(f.dic, company?.dic) || (!f.ico && !f.dic && (printed(company?.ico) || printed(company?.dic)));
  const sellerIco = d => digits(d.seller && d.seller.ico);
  const sameSeller = d => own || !f.ico || !sellerIco(d) || sellerIco(d) === digits(f.ico);
  const kinds = own ? SALE_KINDS : RECEIVED_KINDS;
  const found = (documents || []).filter(d => kinds.includes(d.kind) && sameSeller(d) && d.number === f.number && d.totals && fits(d, f.total));
  if (found.length !== 1) return null;
  const qr = parseEkasaQr(text);
  const okp = String(text).match(/\b[0-9A-F]{8}(?:-[0-9A-F]{8}){4}\b/i);
  const method = paymentMethod(text);
  return {
    documentId: found[0].id,
    payment: { date: f.issueDate || null, amount: f.total, method, source: method === 'CASH' ? 'CASH' : 'MANUAL', ekasaReceiptId: qr?.receiptId || null, ekasaOkp: okp ? okp[0].toUpperCase() : null }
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
