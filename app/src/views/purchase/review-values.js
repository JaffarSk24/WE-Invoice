// The review form's values of a received document and back: what the
// user sees and edits (supplier, numbers, dates, amounts, category,
// payment method, deduction period), the checks before saving, and the
// document rebuilt from the values. Pure functions over plain objects.
import {
  isValidIco, isValidDic, isValidVatId, isValidIban, parseAmount, add, sub, abs, cmp, div, mul, round, sum,
  draftLines, splitRebuiltLines, receivedTotals, withExpenseCategory, expenseCategoryOf, vatDeductionPeriodOf, companySnapshot, EU_COUNTRIES
} from '@we-invoice/core';

export const AMOUNT_FIELDS = Object.freeze(['net', 'vat', 'total']);
// A self-billed invoice (faktúra vyhotovená odberateľom): the customer made
// it out for the company, so the party of the form is the buyer, the
// company the seller, and it is a sale with the customer's own number.
export const SELF_BILLED = 'SELF_BILLING';
const RECEIVED = ['RECEIVED_INVOICE', 'RECEIVED_CREDIT_NOTE', 'EXPENSE_RECEIPT', 'RECEIVED_PROFORMA', SELF_BILLED];

const orEmpty = (v) => (v === null || v === undefined ? '' : String(v));
const orNull = (v) => (v === null || v === undefined || String(v).trim() === '' ? null : String(v).trim());
const idOf = (v) => (orNull(v) ? String(v).replace(/\s/g, '').toUpperCase() : null);

/** Whether a party (or typed IČO and IČ DPH) is the company itself. */
export function isOwnParty(party, company) {
  if (!party || !company) return false;
  const ico = idOf(party.ico);
  const icDph = idOf(party.icDph);
  return Boolean((ico && ico === idOf(company.ico)) || (icDph && icDph === idOf(company.icDph)));
}

// An invoice of the Inbox whose recognised seller is the company itself is
// most likely one the customer made out for it: its buyer is the party. A
// credit note stays a credit note, and an e-invoice that names its type
// offers it only for a self-billed invoice (UBL 389): a copy of the
// company's own invoice (380) is not offered as a sale again.
const SELF_BILLED_TYPE = '389';
const selfBilledInInbox = (doc, company) => doc.status === 'TO_PROCESS' && doc.kind === 'RECEIVED_INVOICE'
  && (!doc.inbox?.invoiceTypeCode || doc.inbox.invoiceTypeCode === SELF_BILLED_TYPE)
  && isOwnParty(doc.seller, company) && Boolean(doc.buyer?.name) && !isOwnParty(doc.buyer, company);

/**
 * The form values of a document. With the company given, an Inbox document
 * the company itself issued opens as a self-billed invoice with its buyer as
 * the party (a suggestion; the user confirms it by saving).
 */
export function valuesOf(doc, { company = null } = {}) {
  const suggested = selfBilledInInbox(doc, company);
  const s = (doc.kind === SELF_BILLED || suggested ? doc.buyer : doc.seller) || {};
  // A blank document (no lines yet) shows empty amounts, not zeros.
  const totals = (doc.lines || []).length ? (doc.totals || {}) : {};
  return {
    kind: suggested ? SELF_BILLED : doc.kind || 'RECEIVED_INVOICE',
    supplierName: orEmpty(s.name), ico: orEmpty(s.ico), dic: orEmpty(s.dic), icDph: orEmpty(s.icDph),
    number: orEmpty(doc.number), vs: orEmpty(doc.vs), ks: orEmpty(doc.ks), ss: orEmpty(doc.ss),
    issueDate: orEmpty(doc.issueDate), taxDate: orEmpty(doc.taxDate), dueDate: orEmpty(doc.dueDate), receivedDate: orEmpty(doc.receivedDate),
    currency: doc.currency || 'EUR',
    net: orEmpty(totals.net), vat: orEmpty(totals.vat), total: orEmpty(totals.payable ?? totals.gross),
    // An eFaktúra stored before the account was copied to payee has it in paymentAccount.
    iban: orEmpty((doc.payee && doc.payee.iban) || (doc.paymentAccount && doc.paymentAccount.iban)),
    category: expenseCategoryOf(doc) || '',
    paymentMethod: doc.paymentMethod || '',
    vatDeductionPeriod: orEmpty(doc.vatDeductionPeriod),
    supplierCashBasis: doc.supplierCashBasis === true ? 'yes' : '',
    note: orEmpty(doc.noteInternal)
  };
}

/**
 * Errors by field, as dictionary keys; an empty object when all is well.
 * With the company given, a self-billed invoice whose customer is the
 * company itself is refused.
 */
export function validateValues(v, { company = null } = {}) {
  const errors = {};
  if (!RECEIVED.includes(v.kind)) errors.kind = 'purchase.error.kind';
  if (!orNull(v.supplierName)) errors.supplierName = 'purchase.error.required';
  if (orNull(v.ico) && !isValidIco(v.ico)) errors.ico = 'purchase.error.ico';
  if (orNull(v.dic) && !isValidDic(v.dic)) errors.dic = 'purchase.error.dic';
  if (orNull(v.icDph) && !isValidVatId(v.icDph)) errors.icDph = 'purchase.error.icDph';
  if (orNull(v.iban) && !isValidIban(v.iban)) errors.iban = 'purchase.error.iban';
  if (!orNull(v.issueDate)) errors.issueDate = 'purchase.error.required';
  if (orNull(v.vs) && !/^\d{1,10}$/.test(v.vs.trim())) errors.vs = 'purchase.error.vs';
  if (orNull(v.ks) && !/^\d{1,4}$/.test(v.ks.trim())) errors.ks = 'purchase.error.ks';
  if (orNull(v.ss) && !/^\d{1,10}$/.test(v.ss.trim())) errors.ss = 'purchase.error.vs';
  if (!/^[A-Z]{3}$/.test(String(v.currency || ''))) errors.currency = 'purchase.error.currency';
  if (orNull(v.vatDeductionPeriod) && !/^\d{4}-(0[1-9]|1[0-2]|Q[1-4])$/.test(v.vatDeductionPeriod.trim())) errors.vatDeductionPeriod = 'purchase.error.period';
  for (const k of AMOUNT_FIELDS) if (orNull(v[k]) && parseAmount(v[k]) === null) errors[k] = 'purchase.error.amount';
  if (!orNull(v.total)) errors.total = 'purchase.error.required';
  const net = parseAmount(v.net);
  const vat = parseAmount(v.vat);
  const total = parseAmount(v.total);
  if (!errors.total && net !== null && vat !== null && total !== null && cmp(abs(sub(add(net, vat), total)), '0.05') > 0) errors.total = 'purchase.error.sum';
  if (v.kind === 'EXPENSE_RECEIPT' && !v.paymentMethod) errors.paymentMethod = 'purchase.error.paymentMethod';
  if (v.kind === SELF_BILLED && isOwnParty({ ico: v.ico, icDph: v.icDph }, company)) {
    errors[isOwnParty({ ico: v.ico }, company) ? 'ico' : 'icDph'] = 'purchase.error.ownCustomer';
  }
  return errors;
}

// The VAT breakdown behind edited amounts: the old one when it still adds
// up, otherwise one row at the rate the amounts imply. Without tax the row
// takes zeroCategory when given, else E for a payer and O otherwise.
export function breakdownFor(old, net, vat, vatPayer, zeroCategory = null) {
  if (old && old.length && cmp(abs(sub(sum(old.map(b => b.base)), net)), '0.01') <= 0 && cmp(abs(sub(sum(old.map(b => b.vat)), vat)), '0.01') <= 0) return old;
  if (!/[1-9]/.test(vat)) return [{ category: zeroCategory || (vatPayer ? 'E' : 'O'), rate: '0', base: net, vat: '0.00' }];
  const exact = div(mul(vat, '100'), net, 4);
  const whole = round(exact, 0);
  const rate = cmp(abs(sub(round(div(mul(net, whole), '100', 6), 2), vat)), '0.05') <= 0 ? String(Number(whole)) : round(exact, 2);
  return [{ category: 'S', rate, base: net, vat }];
}

/**
 * The VAT category of a self-billed invoice without tax, from its customer: a customer in another member state
 * reverse charges it (AE), one outside the EU buys outside the scope of Slovak VAT (O); a Slovak customer keeps
 * the exempt supply (E). A company that is no VAT payer charges no tax at all (O).
 */
export function selfBilledZeroCategory(buyer, vatPayer) {
  if (!vatPayer) return 'O';
  // The country of the address, else of the IČ DPH (EL is Greece), else Slovakia.
  const prefix = String(buyer?.icDph || '').replace(/\s+/g, '').slice(0, 2).toUpperCase();
  const country = String(buyer?.address?.country || (/^[A-Z]{2}$/.test(prefix) ? (prefix === 'EL' ? 'GR' : prefix) : 'SK')).toUpperCase();
  if (country === 'SK') return 'E';
  return EU_COUNTRIES.includes(country) || country === 'XI' ? 'AE' : 'O';
}

const zeroAmount = (v) => !/[1-9]/.test(String(v ?? ''));
// The categories the Inbox drafts on a line it could not classify.
const GUESSED = ['', 'O', 'S'];
const guessedZero = (l) => !l.vatCategory || l.vatCategory === 'O' || (l.vatCategory === 'S' && zeroAmount(l.vatRate));

// A self-billed invoice without tax: the lines the Inbox only guessed (no category, O, or S without a rate, as it
// drafts them from a total or a zero VAT) take the category of its customer even when the amounts stay, and the
// breakdown is built again from them. A category the document itself states (AE, K, G, Z, E) is left as it is.
function withSelfBilledZeroLines(doc, { total, net, vat }, zero) {
  const lines = doc.lines || [];
  if (!zero || (vat !== null && !zeroAmount(vat)) || !lines.length) return doc;
  let rewritten = false;
  let zeroLines = 0;
  const next = lines.map(l => {
    if ((l.kind && l.kind !== 'ITEM') || !guessedZero(l)) return l;
    zeroLines += 1;
    if (l.vatCategory === zero && (l.vatRate === null || l.vatRate === undefined)) return l;
    rewritten = true;
    const kept = l.vatCategory === zero;
    return { ...l, vatCategory: zero, vatRate: null, exemptionReasonCode: kept ? l.exemptionReasonCode ?? null : null, exemptionReasonText: kept ? l.exemptionReasonText ?? null : null };
  });
  if (!zeroLines) return doc;
  const breakdown = (doc.totals && doc.totals.breakdown) || [];
  const stale = !breakdown.length || breakdown.some(b => b.category !== zero && GUESSED.includes(b.category || '') && zeroAmount(b.vat));
  if (!rewritten && !stale) return doc;
  const out = { ...doc, lines: next };
  out.totals = receivedTotals(out, { total, net, vat });
  return out;
}

function amountsChanged(doc, net, vat, total) {
  const t = doc.totals || {};
  const same = (a, b) => (a === null && (b === null || b === undefined)) || (a !== null && b !== undefined && b !== null && cmp(a, b) === 0);
  return !(same(net, t.net ?? null) && same(vat, t.vat ?? null) && same(total, t.payable ?? null));
}

// The stored party the typed one builds on. Without a switch of the side it
// is the party of the form. On a switch between a received kind and a
// self-billed invoice the party of the form was the other side, so its
// address, contact, e-mail, phone and Peppol id are left out; the other
// side of the document is kept only when it is the party typed (same IČO or
// IČ DPH) and not the company, as the buyer of a self-billed invoice that
// came to the Inbox.
function baseParty(doc, typed, { switched, wasSelfBilled, company }) {
  if (!switched) return (wasSelfBilled ? doc.buyer : doc.seller) || {};
  const other = wasSelfBilled ? doc.seller : doc.buyer;
  const same = other && ((typed.ico && idOf(other.ico) === idOf(typed.ico)) || (typed.icDph && idOf(other.icDph) === typed.icDph));
  if (!same || isOwnParty(other, company)) return {};
  const { contactId, ...rest } = other;
  void contactId;
  return rest;
}

// The amounts as typed; the base of an amount left empty follows from the total and the VAT.
function typedAmounts(v) {
  const total = round(parseAmount(v.total), 2);
  const vat = orNull(v.vat) ? round(parseAmount(v.vat), 2) : null;
  const net = orNull(v.net) ? round(parseAmount(v.net), 2) : (vat !== null ? round(sub(total, vat), 2) : null);
  return { total, vat, net };
}

/** Whether the typed amounts differ from the ones of the document, so that saving rebuilds its lines from them. */
export function amountsEdited(doc, v) {
  if (parseAmount(v.total) === null) return false;
  const { total, vat, net } = typedAmounts(v);
  return amountsChanged(doc, net, vat, total);
}

/** The document with the form values applied (lines and totals rebuilt when the amounts changed). */
export function applyValues(doc, v, { company = null } = {}) {
  const icDph = idOf(v.icDph);
  const selfBilled = v.kind === SELF_BILLED;
  const wasSelfBilled = doc.kind === SELF_BILLED;
  const switched = selfBilled !== wasSelfBilled;
  const own = company ? companySnapshot(company) : null;
  const fields = { name: v.supplierName.trim(), ico: orNull(v.ico), dic: orNull(v.dic), icDph, vatPayer: Boolean(icDph) };
  const typed = { ...baseParty(doc, fields, { switched, wasSelfBilled, company }), ...fields };
  // An issued tax document keeps the seller it was made out with; the company is taken on the switch only.
  const seller = selfBilled ? ((wasSelfBilled && doc.seller) || own || doc.seller || {}) : typed;
  const buyer = selfBilled ? typed : (wasSelfBilled && own ? own : doc.buyer);
  const { total, vat, net } = typedAmounts(v);
  let next = {
    ...doc, kind: v.kind, seller, buyer, contactId: switched ? typed.contactId ?? null : typed.contactId ?? doc.contactId ?? null, number: orNull(v.number), vs: orNull(v.vs), ks: orNull(v.ks), ss: orNull(v.ss),
    issueDate: orNull(v.issueDate), taxDate: orNull(v.taxDate) || orNull(v.issueDate), dueDate: orNull(v.dueDate), receivedDate: orNull(v.receivedDate),
    currency: v.currency, payee: !selfBilled && orNull(v.iban) ? { ...(doc.payee || {}), iban: v.iban.replace(/\s/g, '').toUpperCase() } : null,
    noteInternal: orNull(v.note)
  };
  if (v.paymentMethod) next.paymentMethod = v.paymentMethod;
  else delete next.paymentMethod;
  if (amountsChanged(doc, net, vat, total) || !(doc.lines || []).length) {
    const zero = selfBilled ? selfBilledZeroCategory(typed, seller.vatPayer) : null;
    const amounts = { total, net, vat, breakdown: net !== null && vat !== null ? breakdownFor(doc.totals && doc.totals.breakdown, net, vat, seller.vatPayer, zero) : [] };
    const lineName = ((doc.lines || []).find(l => l.name) || {}).name || typed.name;
    const rebuilt = draftLines(amounts, { lineName, vatPayer: seller.vatPayer });
    // Fuel and other goods on one purchase stay apart, each with its own deduction.
    next.lines = selfBilled ? rebuilt : splitRebuiltLines(doc, rebuilt);
    next.totals = receivedTotals(next, amounts);
  }
  if (selfBilled) next = withSelfBilledZeroLines(next, { total, net, vat }, selfBilledZeroCategory(typed, seller.vatPayer));
  if (selfBilled) {
    // A sale in another currency keeps the ECB rate the review fetched (review-fx.js), as an issued invoice does.
    if (v.currency === 'EUR') Object.assign(next, { fxRate: null, fxRateDate: null, fxSource: null });
    else if (v.fxRate) Object.assign(next, { fxRate: v.fxRate, fxRateDate: v.fxRateDate || null, fxSource: v.fxSource || 'ECB' });
    // A sale: no expense category, deduction or supplier's cash scheme.
    next = withExpenseCategory(next, null);
    next.vatDeductionPeriod = null;
    delete next.supplierCashBasis;
    return next;
  }
  next = withExpenseCategory(next, orNull(v.category));
  next.vatDeductionPeriod = orNull(v.vatDeductionPeriod) || vatDeductionPeriodOf(next, company);
  // A supplier under the cash scheme (222/2004 § 68d ods. 4): its tax is deducted payment by payment.
  if (v.supplierCashBasis === 'yes') next.supplierCashBasis = true;
  else delete next.supplierCashBasis;
  return next;
}
