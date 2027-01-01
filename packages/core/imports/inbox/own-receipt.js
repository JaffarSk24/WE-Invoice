// A receipt of the company's own cash register told without eKasa (no
// network, or a receipt issued minutes ago that eKasa does not give yet):
// the register code printed on every receipt holds the DIC of its owner.
// Such a receipt is income, never an expense. A receipt for an invoice
// prints the number of the invoice, which names the payment it belongs to.
import { registerCodeOf } from './receipt-text.js';

const digits = (v) => String(v || '').replace(/\D/g, '');
const squash = (v) => String(v || '').replace(/\s+/g, '').toUpperCase();

// 888 (a register) or 999 (a portable one), the DIC of its owner, a serial number.
const CODE = /^(?:888|999)(\d{10})\d{3,4}$/;

/** The DIC of the company whose register issued the receipt, or null. */
export function registerOwner(receipt, text) {
  const m = CODE.exec(digits((receipt && receipt.cashRegisterCode) || registerCodeOf(text)));
  return m ? m[1] : null;
}

/** True when the register code of the receipt carries the DIC of the company. */
export function isOwnRegister(receipt, text, company) {
  const dic = digits(company && company.dic);
  return dic.length === 10 && registerOwner(receipt, text) === dic;
}

/** The invoice number a receipt for an invoice prints ("Cislo faktury: 2026105"), or null. */
export function invoiceNumberOnReceipt(text) {
  const m = /[\u010dc][\u00edi]slo[ \t]+fakt[\u00fau]ry[ \t]*:?[ \t]*([\p{L}\p{N}](?:[^\n]*?\S)??)(?=[ \t]{2,}|[ \t]*(?:\r?\n|$))/iu.exec(String(text || '').normalize('NFC'));
  return m ? m[1] : null;
}

/** The documents a printed number names: those with that number, else those with it as the variable symbol (a proforma and its invoice may share one). */
export function namedDocuments(printed, documents, { symbol = true } = {}) {
  const p = squash(printed);
  if (!p) return [];
  const byNumber = documents.filter(d => squash(d.number) === p);
  return byNumber.length || !symbol ? byNumber : documents.filter(d => squash(d.vs) === p);
}
