// Matching rules for one transaction and one document (03-features.md
// § 3.9), strongest first:
//   VS + amount              100  exact payment; the VS of the payment
//                                 may be the document number, as with a
//                                 supplier whose own VS is the customer
//                                 number and who asks for the invoice
//                                 number in the payment
//   IBAN + amount             90
//   VS, other amount          85  partial payment or overpayment
//   number in message         80  (70 with another amount)
//   amount + name             60  a suggestion only
//   IBAN, other amount        50  only when the party has one open document
//   card, amount and date  90/75  a card payment names a shop, not the
//                                 supplier: the same amount within 3 days
//                                 of a document paid by card (90), or
//                                 within 7 days otherwise (75)
// Every proposal carries its reasons as codes, so the interface explains
// it in the user's language, and the amount it would record.
import { abs, round, cmp, sub } from '../../../money/index.js';
import { symbolDigits } from '../text.js';
import { docVs, partyIban, partyOf, namesMatch, searchText, digitRuns } from './candidates.js';

export const CONFIDENCE = Object.freeze({
  VS_AMOUNT: 100, IBAN_AMOUNT: 90, VS_OTHER_AMOUNT: 85, NUMBER: 80, NUMBER_OTHER_AMOUNT: 70, NAME_AMOUNT: 60, IBAN_OTHER_AMOUNT: 50,
  CARD_AMOUNT: 90, CARD_AMOUNT_NEAR: 75
});

const DAY = 24 * 60 * 60 * 1000;
const daysApart = (a, b) => (a && b ? Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / DAY : null);

const nearest = (date, others) => {
  const found = others.map(o => daysApart(date, o)).filter(d => d !== null);
  return found.length ? Math.min(...found) : null;
};

// A movement as a card payment shows it: no counter account and no symbol.
const cardLike = (tx) => !tx.counterpartyIban && !tx.vs;

/** Confidence from which a proposal is ticked in the confirmation dialog. */
export const PRESELECT_FROM = 90;

function kindOf(paid, open) {
  const c = cmp(paid, open);
  if (c === 0) return 'EXACT';
  return c < 0 ? 'PARTIAL' : 'OVERPAID';
}

function numberInText(doc, text) {
  const number = String(doc.number || '').toUpperCase().replace(/[\s-]/g, '');
  return number.length >= 4 && text.includes(number);
}

// The document number as a variable symbol: only a number made of digits (spaces, dashes and slashes aside) of at least four of them, so a
// number like FV-12 never turns into a symbol that a payment of another document could carry by chance.
function numberAsVs(doc) {
  const number = String(doc.number || '');
  if (!/^[\d\s\-/]+$/.test(number)) return null;
  const digits = symbolDigits(number);
  return digits && digits.length >= 4 ? digits : null;
}

// The bank line of a receipt with items left out: what was paid for all of them (candidates.js).
export const wholeReceipt = (paid, candidate) => Boolean(candidate.whole) && cmp(paid, candidate.whole) === 0;

/** What ties a transaction to one candidate: the facts the rules use. */
export function evidence(tx, candidate, openByParty = 1) {
  const paid = round(abs(tx.amount), 2);
  const vs = docVs(candidate.doc);
  const iban = partyIban(candidate);
  const party = partyOf(candidate.doc);
  const names = [candidate.contact?.name, party?.name].filter(Boolean);
  return {
    paid,
    amount: cmp(paid, candidate.open) === 0 || wholeReceipt(paid, candidate),
    // The card paid the whole receipt: a card line of the counted amount alone is more likely another purchase, so it is never ticked.
    countedOnly: Boolean(candidate.whole) && !wholeReceipt(paid, candidate),
    vs: Boolean(tx.vs && ((vs && vs === tx.vs) || numberAsVs(candidate.doc) === tx.vs)),
    vsInText: Boolean(vs && !tx.vs && vs.length >= 4 && digitRuns(tx).has(vs)),
    iban: Boolean(iban && tx.counterpartyIban && iban === tx.counterpartyIban),
    number: numberInText(candidate.doc, searchText(tx)),
    name: Boolean(tx.counterpartyName && names.some(n => namesMatch(n, tx.counterpartyName))),
    soleOpen: openByParty === 1,
    // The nearer of the document's date and, for a hand payment, the date
    // typed for it (often the due date rather than the day of the card).
    days: nearest(tx.date, [candidate.paymentDate, candidate.doc.issueDate]),
    byCard: (candidate.paymentMethod || candidate.doc.paymentMethod) === 'CARD',
    card: cardLike(tx)
  };
}

/**
 * The best rule that fits, as a proposal, or null.
 * @returns {{docId: string, docIds: string[], confidence: number, reason: string, reasons: string[], kind: string,
 *   allocations: Array<{docId: string, amount: string}>, difference: string}|null}
 */
export function scoreCandidate(tx, candidate, openByParty = 1) {
  const e = evidence(tx, candidate, openByParty);
  const extra = [e.iban && 'IBAN', e.name && 'NAME'].filter(Boolean);
  let rule = null;
  let reasons = [];
  if (e.vs && e.amount) { rule = 'VS_AMOUNT'; reasons = ['VS', 'AMOUNT', ...extra]; }
  else if (e.iban && e.amount) { rule = 'IBAN_AMOUNT'; reasons = ['IBAN', 'AMOUNT', ...(e.name ? ['NAME'] : [])]; }
  else if (e.card && e.amount && e.days !== null && e.days <= 3 && e.byCard && !e.countedOnly) { rule = 'CARD_AMOUNT'; reasons = ['CARD', 'AMOUNT', 'DATE']; }
  else if (e.card && e.amount && e.days !== null && e.days <= 7 && !e.name) { rule = 'CARD_AMOUNT_NEAR'; reasons = ['AMOUNT', 'DATE']; }
  else if (e.vs) { rule = 'VS_OTHER_AMOUNT'; reasons = ['VS', ...extra]; }
  else if ((e.number || e.vsInText) && e.amount) { rule = 'NUMBER'; reasons = [e.number ? 'NUMBER' : 'VS_IN_TEXT', 'AMOUNT', ...extra]; }
  else if (e.number || e.vsInText) { rule = 'NUMBER_OTHER_AMOUNT'; reasons = [e.number ? 'NUMBER' : 'VS_IN_TEXT', ...extra]; }
  else if (e.name && e.amount) { rule = 'NAME_AMOUNT'; reasons = ['NAME', 'AMOUNT']; }
  else if (e.iban && e.soleOpen) { rule = 'IBAN_OTHER_AMOUNT'; reasons = ['IBAN', ...(e.name ? ['NAME'] : [])]; }
  if (!rule) return null;
  return {
    docId: candidate.doc.id,
    docIds: [candidate.doc.id],
    confidence: CONFIDENCE[rule],
    reason: rule,
    reasons,
    kind: kindOf(e.paid, candidate.open),
    // Of a receipt with items left out only the counted part pays it; the rest was not the company's cost.
    allocations: [{ docId: candidate.doc.id, amount: wholeReceipt(e.paid, candidate) ? candidate.open : e.paid }],
    difference: round(sub(e.paid, candidate.open), 2)
  };
}
