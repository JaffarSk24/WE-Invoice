// A received invoice of a supplier under the cash scheme (222/2004 § 68d) together with the credit notes that correct it. The buyer's
// deduction at any day is the VAT share of the smaller of the net money paid and the corrected gross: it grows with each payment
// (§ 68d ods. 4, § 49 ods. 1) and falls the day he receives a credit note (§ 53 ods. 1 písm. a), ods. 2 písm. a) bod 1), whenever the
// supplier refunds, because the § 68d timing of the correction covers only an increase (§ 53 ods. 2 písm. b)) and § 68d ods. 8 binds
// the supplier. A returned payment is a negative payment of the invoice and takes its share back the day it is returned.
import { add, sub, mul, div, round, cmp, sum, isZero, isNegative } from '../money/index.js';
import { documentGroups, documentSign, signed } from './amounts.js';
import { paymentAmountOf } from '../payments/sign.js';

const keyOf = (g) => `${g.category}|${g.rate ?? ''}`;
const counts = (document, x) => !x.deleted && (!x.currency || x.currency === document.currency);

function eventsOf(invoice, notes) {
  const events = [];
  for (const x of (invoice.payments || []).filter(p => counts(invoice, p))) {
    const date = invoice.receivedDate && invoice.receivedDate > x.date ? invoice.receivedDate : x.date;
    events.push({ date, document: invoice, paymentId: x.id, paid: paymentAmountOf(invoice, x), groups: [] });
  }
  for (const note of notes) {
    const groups = documentGroups(note);
    const sign = documentSign(note, groups);
    events.push({ date: note.receivedDate || note.issueDate || '', document: note, paid: '0.00', groups: groups.map(g => ({ ...g, base: signed(g.base, sign), vat: signed(g.vat, sign) })) });
    for (const x of (note.payments || []).filter(p => counts(note, p))) events.push({ date: x.date, document: note, paymentId: x.id, paid: signed(paymentAmountOf(note, x), sign), groups: [] });
  }
  return events.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/**
 * The changes of the deduction, each on the day of its payment, refund or receipt of a credit note.
 * @param {object} invoice  the received invoice carrying supplierCashBasis
 * @param {Array<object>} groups  its VAT groups to place
 * @param {Array<object>} notes  the received credit notes correcting it
 * @returns {Array<{document: object, date: string, paymentId?: string, group: object}>}
 */
export function supplierCashPlacements(invoice, groups, notes) {
  const state = new Map(groups.map(g => [keyOf(g), { ...g }]));
  const before = new Map();
  const result = [];
  let paid = '0.00';
  for (const event of eventsOf(invoice, notes)) {
    paid = add(paid, event.paid);
    for (const g of event.groups) {
      const now = state.get(keyOf(g));
      state.set(keyOf(g), now ? { ...now, base: add(now.base, g.base), vat: add(now.vat, g.vat) } : { ...g });
    }
    const gross = sum([...state.values()].map(g => add(g.base, g.vat)));
    const settled = cmp(gross, '0') <= 0 || isNegative(paid) ? '0' : cmp(paid, gross) < 0 ? paid : gross;
    for (const [key, g] of state) {
      const share = (value) => (isZero(settled) ? '0.00' : round(div(mul(value, settled), gross, 10), 2));
      const target = { base: share(g.base), vat: share(g.vat) };
      const last = before.get(key) || { base: '0.00', vat: '0.00' };
      before.set(key, target);
      const group = { category: g.category, rate: g.rate, base: sub(target.base, last.base), vat: sub(target.vat, last.vat) };
      if (!isZero(group.base) || !isZero(group.vat)) result.push({ document: event.document, date: event.date, paymentId: event.paymentId, group });
    }
  }
  return result;
}

/** A received invoice of a supplier under § 68d ("daň sa uplatňuje na základe prijatia platby"), or a credit note correcting one. */
export function supplierCashBasis(document, direction, treatment, byId = new Map()) {
  if (direction !== 'IN' || treatment !== 'DOMESTIC') return false;
  if (document.kind === 'RECEIVED_INVOICE') return document.supplierCashBasis === true;
  const link = (document.links || []).find(l => l.kind === 'CORRECTS');
  return document.kind === 'RECEIVED_CREDIT_NOTE' && (link ? byId.get(link.docId) : null)?.supplierCashBasis === true;
}
