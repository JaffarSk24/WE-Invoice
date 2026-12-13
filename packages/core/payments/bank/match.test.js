// Matching bank transactions with documents: every rule of § 3.9, partial
// payments and overpayments, one transaction for several documents and
// several transactions for one, and recording the confirmed match.
import { describe, it, expect } from 'vitest';
import { matchBankTx, matchStatement, applyMatch, unapplyMatch, makePayment, addPayment, replacePayment, statusAfterPayments, removePayments } from './index.js';
import { paymentState } from '../index.js';

let n = 0;
function doc(fields = {}) {
  n += 1;
  const payable = fields.payable ?? '100.00';
  return {
    id: fields.id || `d${n}`, kind: 'INVOICE', status: 'ISSUED', currency: 'EUR', number: `FA2026${String(n).padStart(4, '0')}`,
    vs: `2026${String(n).padStart(4, '0')}`, issueDate: '2026-09-01', dueDate: '2026-09-15', contactId: null,
    buyer: { name: 'Nobody' }, lines: [], payments: [], totals: { net: payable, vat: '0', gross: payable, payable }, ...fields
  };
}
const tx = (fields) => ({ id: 'tx1', date: '2026-10-05', currency: 'EUR', amount: '100.00', vs: null, counterpartyIban: null, counterpartyName: null, message: null, ref: null, ...fields });

const ALFA = { id: 'c-alfa', name: 'Alfa s.r.o.', iban: 'SK9709000000001234567891' };
const BETA = { id: 'c-beta', name: 'Beta, a.s.', iban: 'SK0902000000004400112233' };

describe('single document rules', () => {
  it('1. VS and amount: 100, exact', () => {
    const d = doc({ vs: '20260001' });
    const [best] = matchBankTx(tx({ vs: '20260001' }), [d]);
    expect(best).toMatchObject({ docId: d.id, confidence: 100, reason: 'VS_AMOUNT', kind: 'EXACT', difference: '0.00' });
    expect(best.reasons).toEqual(['VS', 'AMOUNT']);
  });

  it('2. VS with leading zeros in the statement still matches', () => {
    const d = doc({ vs: '20260001' });
    expect(matchBankTx(tx({ vs: '20260001' }), [d])[0].confidence).toBe(100);
    expect(matchBankTx(tx({ vs: '20260001' }), [{ ...d, vs: '0020260001' }])[0].confidence).toBe(100);
  });

  it('3. VS with a smaller amount: a partial payment', () => {
    const d = doc({ vs: '777' });
    const [best] = matchBankTx(tx({ vs: '777', amount: '40.00' }), [d]);
    expect(best).toMatchObject({ confidence: 85, reason: 'VS_OTHER_AMOUNT', kind: 'PARTIAL', difference: '-60.00' });
    expect(best.allocations).toEqual([{ docId: d.id, amount: '40.00' }]);
  });

  it('4. VS with a larger amount: an overpayment records the whole amount', () => {
    const d = doc({ vs: '778' });
    const [best] = matchBankTx(tx({ vs: '778', amount: '120.00' }), [d]);
    expect(best).toMatchObject({ kind: 'OVERPAID', difference: '20.00' });
    expect(best.allocations[0].amount).toBe('120.00');
  });

  it('5. IBAN of the contact and the amount: 90', () => {
    const d = doc({ contactId: ALFA.id, vs: '1' });
    const [best] = matchBankTx(tx({ counterpartyIban: ALFA.iban, counterpartyName: 'ALFA SRO' }), [d], [ALFA]);
    expect(best).toMatchObject({ confidence: 90, reason: 'IBAN_AMOUNT' });
    expect(best.reasons).toEqual(['IBAN', 'AMOUNT', 'NAME']);
  });

  it('6. document number in the message: 80, or 70 with another amount', () => {
    const d = doc({ number: 'FA-2026-0042', vs: '99' });
    expect(matchBankTx(tx({ message: 'Uhrada FA2026004' }), [d])[0]).toBeUndefined();
    expect(matchBankTx(tx({ message: 'Uhrada fa 2026 0042' }), [d])[0]).toMatchObject({ confidence: 80, reason: 'NUMBER' });
    expect(matchBankTx(tx({ message: 'FA-2026-0042', amount: '50.00' }), [d])[0]).toMatchObject({ confidence: 70, kind: 'PARTIAL' });
  });

  it('7. the VS written in the message when the VS field is empty', () => {
    const d = doc({ vs: '20261234' });
    expect(matchBankTx(tx({ message: 'platba 20261234 dakujem' }), [d])[0]).toMatchObject({ confidence: 80, reasons: ['VS_IN_TEXT', 'AMOUNT'] });
  });

  it('8. amount and name only: a 60 suggestion, legal forms ignored', () => {
    const d = doc({ contactId: BETA.id, vs: '5' });
    const [best] = matchBankTx(tx({ counterpartyName: 'BETA AS' }), [d], [BETA]);
    expect(best).toMatchObject({ confidence: 60, reason: 'NAME_AMOUNT' });
  });

  it('9. IBAN with another amount only when the party has a single open document', () => {
    const one = doc({ contactId: ALFA.id, vs: '6' });
    expect(matchBankTx(tx({ counterpartyIban: ALFA.iban, amount: '30.00' }), [one], [ALFA])[0]).toMatchObject({ confidence: 50, kind: 'PARTIAL' });
    const two = doc({ contactId: ALFA.id, vs: '7' });
    expect(matchBankTx(tx({ counterpartyIban: ALFA.iban, amount: '30.00' }), [one, two], [ALFA])).toEqual([]);
  });

  it('10. nothing in common: no proposal', () => {
    expect(matchBankTx(tx({ vs: '1', amount: '13.00', counterpartyName: 'Someone' }), [doc({ vs: '2' })])).toEqual([]);
  });
});

describe('which documents are candidates', () => {
  it('11. incoming money pays our invoices, outgoing money received ones', () => {
    const ours = doc({ vs: '42' });
    const received = doc({ kind: 'RECEIVED_INVOICE', status: 'PROCESSED', vs: '42', seller: { name: 'Dod' } });
    expect(matchBankTx(tx({ vs: '42' }), [ours, received]).map(p => p.docId)).toEqual([ours.id]);
    expect(matchBankTx(tx({ vs: '42', amount: '-100.00' }), [ours, received]).map(p => p.docId)).toEqual([received.id]);
  });

  it('12. drafts, cancelled, paid documents and other currencies are skipped', () => {
    const docs = [
      doc({ vs: '9', status: 'DRAFT' }), doc({ vs: '9', status: 'CANCELLED' }), doc({ vs: '9', currency: 'CZK' }),
      doc({ vs: '9', payments: [{ id: 'p', date: '2026-09-02', amount: '100.00', method: 'TRANSFER', source: 'MANUAL' }] })
    ];
    // The paid one comes back only as the payment already recorded on it.
    const proposals = matchBankTx(tx({ vs: '9' }), docs);
    expect(proposals.map(p => [p.docId, p.recorded])).toEqual([[docs[3].id, true]]);
  });

  it('13. the open amount after an earlier partial payment is what must match', () => {
    const d = doc({ vs: '10', payments: [{ id: 'p', date: '2026-09-02', amount: '60.00', currency: 'EUR', method: 'TRANSFER', source: 'MANUAL' }] });
    expect(matchBankTx(tx({ vs: '10', amount: '40.00' }), [d])[0]).toMatchObject({ confidence: 100, kind: 'EXACT' });
  });
});

describe('several documents and several transactions', () => {
  it('14. one payment naming two invoices pays both, oldest due first', () => {
    const a = doc({ vs: '20260101', dueDate: '2026-09-10', payable: '70.00' });
    const b = doc({ vs: '20260102', dueDate: '2026-09-01', payable: '30.00' });
    const [best] = matchBankTx(tx({ message: 'VS 20260101 a 20260102' }), [a, b]);
    expect(best).toMatchObject({ reason: 'REFS_SUM', confidence: 90, kind: 'MULTI' });
    expect(best.allocations).toEqual([{ docId: b.id, amount: '30.00' }, { docId: a.id, amount: '70.00' }]);
  });

  it('15. one party pays the sum of some of its open invoices', () => {
    const docs = ['10.00', '25.50', '64.50', '99.00'].map(p => doc({ contactId: ALFA.id, payable: p, vs: null }));
    const [best] = matchBankTx(tx({ counterpartyIban: ALFA.iban, amount: '90.00' }), docs, [ALFA]);
    expect(best).toMatchObject({ reason: 'IBAN_SUM', confidence: 80 });
    expect(best.allocations.map(a => a.amount)).toEqual(['25.50', '64.50']);
  });

  it('15a. a sum that leaves an earlier due invoice of the party open says so (513/1991 § 330 ods. 1)', () => {
    const a = doc({ contactId: ALFA.id, vs: null, dueDate: '2026-09-01', payable: '100.00' });
    const b = doc({ contactId: ALFA.id, vs: null, dueDate: '2026-09-10', payable: '50.00' });
    const c = doc({ contactId: ALFA.id, vs: null, dueDate: '2026-09-20', payable: '70.00' });
    const [best] = matchBankTx(tx({ counterpartyIban: ALFA.iban, amount: '120.00' }), [a, b, c], [ALFA]);
    expect(best).toMatchObject({ reason: 'IBAN_SUM', reasons: ['IBAN', 'AMOUNT_SUM', 'EARLIER_DUE_OPEN'] });
    expect(best.allocations.map(x => x.docId)).toEqual([b.id, c.id]);
    const [first] = matchBankTx(tx({ counterpartyIban: ALFA.iban, amount: '150.00' }), [a, b, c], [ALFA]);
    expect(first.reasons).toEqual(['IBAN', 'AMOUNT_SUM']);
  });

  it('15b. one document of the amount while one due earlier stays open is said and not ticked (513/1991 § 330 ods. 1)', () => {
    const a = doc({ contactId: ALFA.id, vs: null, dueDate: '2026-09-01', payable: '100.00' });
    const b = doc({ contactId: ALFA.id, vs: null, dueDate: '2026-09-10', payable: '50.00' });
    const [result] = matchStatement([tx({ counterpartyIban: ALFA.iban, amount: '50.00' })], [a, b], [ALFA]);
    expect(result).toMatchObject({ preselected: null, proposals: [{ reason: 'IBAN_AMOUNT', docId: b.id, reasons: ['IBAN', 'AMOUNT', 'EARLIER_DUE_OPEN'] }] });
    const [named] = matchStatement([tx({ counterpartyIban: ALFA.iban, amount: '100.00' })], [a, b], [ALFA]);
    expect(named.preselected).toMatchObject({ docId: a.id, reasons: ['IBAN', 'AMOUNT'] });
  });

  it('15c. an earlier due document found by the name alone counts too', () => {
    const a = doc({ contactId: null, buyer: { name: 'Alfa s.r.o.' }, vs: null, dueDate: '2026-09-01', payable: '100.00' });
    const [b, c] = [['2026-09-10', '50.00'], ['2026-09-20', '70.00']].map(([dueDate, payable]) => doc({ contactId: ALFA.id, vs: null, dueDate, payable }));
    const [best] = matchBankTx(tx({ counterpartyIban: ALFA.iban, counterpartyName: 'Alfa s.r.o.', amount: '120.00' }), [a, b, c], [ALFA]);
    expect(best).toMatchObject({ reason: 'IBAN_SUM', reasons: ['IBAN', 'AMOUNT_SUM', 'EARLIER_DUE_OPEN'] });
  });

  it('16. two named invoices and too little money: the older one is paid in full', () => {
    const a = doc({ vs: '30001', dueDate: '2026-09-01', payable: '50.00' });
    const b = doc({ vs: '30002', dueDate: '2026-09-20', payable: '50.00' });
    const [best] = matchBankTx(tx({ message: '30001, 30002', amount: '70.00' }), [a, b]).filter(p => p.docIds.length === 2);
    expect(best).toMatchObject({ reason: 'REFS', kind: 'MULTI_PARTIAL' });
    expect(best.allocations).toEqual([{ docId: a.id, amount: '50.00' }, { docId: b.id, amount: '20.00' }]);
  });

  it('17. two partial payments in one statement are matched one after the other', () => {
    const d = doc({ vs: '555', payable: '100.00' });
    const results = matchStatement([tx({ id: 't2', vs: '555', amount: '60.00', date: '2026-10-06' }), tx({ id: 't1', vs: '555', amount: '40.00', date: '2026-10-05' })], [d]);
    expect(results[1].preselected).toBeNull();
    expect(results[1].proposals[0]).toMatchObject({ confidence: 85, kind: 'PARTIAL' });
    expect(results[0].proposals[0].kind).toBe('PARTIAL');
  });

  it('18. a confident match reserves the money so the next line does not take the same invoice', () => {
    const d = doc({ vs: '556' });
    const results = matchStatement([tx({ id: 't1', vs: '556' }), tx({ id: 't2', vs: '556' })], [d]);
    expect(results[0].preselected).toMatchObject({ confidence: 100 });
    expect(results[1].proposals).toEqual([]);
  });

  it('19. already confirmed transactions are not matched again', () => {
    const results = matchStatement([tx({ vs: '557', matched: { docId: 'x', confidence: 100, confirmed: true } })], [doc({ vs: '557' })]);
    expect(results[0].proposals).toEqual([]);
  });
});

describe('recording the match', () => {
  it('20. confirming writes the payment, marks the transaction and the invoice becomes paid', () => {
    const d = doc({ vs: '600' });
    const t = tx({ vs: '600' });
    const [best] = matchBankTx(t, [d]);
    const result = applyMatch(t, best, [d], { newId: () => 'pay-1' });
    expect(result.tx.matched).toEqual({ docId: d.id, confidence: 100, confirmed: true });
    const patch = result.documents[0].patch;
    expect(patch.status).toBe('PAID');
    expect(patch.payments[0]).toMatchObject({ id: 'pay-1', date: '2026-10-05', amount: '100.00', method: 'TRANSFER', source: 'BANK_IMPORT', bankTxId: 'tx1' });
    expect(paymentState({ ...d, ...patch })).toBe('PAID');
  });

  it('21. undoing removes only the payments of that transaction', () => {
    const d = doc({ vs: '601', payments: [{ id: 'm', date: '2026-09-01', amount: '10.00', method: 'CASH', source: 'MANUAL', bankTxId: null }] });
    const paid = { ...d, ...addPayment(d, makePayment(d, { date: '2026-10-05', amount: '90.00', bankTxId: 'tx1', source: 'BANK_IMPORT' })) };
    expect(paid.status).toBe('PAID');
    const undone = unapplyMatch({ id: 'tx1' }, [paid]);
    expect(undone.documents[0].patch.payments.map(p => p.id)).toEqual(['m']);
    expect(undone.documents[0].patch.status).toBe('PARTIALLY_PAID');
    expect(undone.tx.matched).toBeNull();
  });

  it('22. statuses follow the payment state and keep drafts and received flows sane', () => {
    expect(statusAfterPayments(doc({ status: 'DRAFT' }))).toBe('DRAFT');
    const received = doc({ kind: 'RECEIVED_INVOICE', status: 'PAID' });
    expect(statusAfterPayments(received)).toBe('PROCESSED');
    const ours = doc({ status: 'PAID' });
    expect(statusAfterPayments(ours)).toBe('ISSUED');
  });

  it('22a. a sent document is sent again once nothing is paid, whichever way the payment left', () => {
    const mailed = doc({ status: 'PAID', sendLog: [{ at: '2026-10-01T10:00:00.000Z', channel: 'EMAIL', result: 'SENT' }] });
    expect(statusAfterPayments(mailed)).toBe('SENT');
    expect(statusAfterPayments(doc({ status: 'PAID', peppol: { sentAt: '2026-10-01T10:00:00.000Z' } }))).toBe('SENT');
    expect(statusAfterPayments(doc({ status: 'PAID', sendLog: [{ result: 'FAILED' }] }))).toBe('ISSUED');
    // Marked sent by hand: only the change log knows.
    const marked = doc({ status: 'PARTIALLY_PAID' });
    const log = [{ entityId: marked.id, changes: [{ field: 'status', from: 'ISSUED', to: 'SENT' }] }];
    expect(statusAfterPayments(marked, log)).toBe('SENT');
    expect(statusAfterPayments(marked, [{ entityId: 'other', changes: log[0].changes }])).toBe('ISSUED');
    const paid = { ...marked, ...addPayment(marked, makePayment(marked, { date: '2026-10-05', amount: '100.00', bankTxId: 'tx1', source: 'BANK_IMPORT' })) };
    expect(removePayments(paid, () => true, log).status).toBe('SENT');
    expect(unapplyMatch({ id: 'tx1' }, [paid], log).documents[0].patch.status).toBe('SENT');
    // A received document has no sent status.
    expect(statusAfterPayments(doc({ kind: 'RECEIVED_INVOICE', status: 'PAID', sendLog: mailed.sendLog }))).toBe('PROCESSED');
  });

  it('22b. an edited payment keeps its id and place and moves the status', () => {
    const d = doc({ payments: [
      { id: 'a', date: '2026-09-01', amount: '40.00', currency: 'EUR', method: 'CARD', source: 'MANUAL' },
      { id: 'b', date: '2026-09-02', amount: '60.00', currency: 'EUR', method: 'TRANSFER', source: 'MANUAL' }
    ], status: 'PAID' });
    const patch = replacePayment(d, 'a', { date: '2026-09-03', amount: '30', method: 'CASH', source: 'CASH', cashBookId: 'cb1', note: 'Fixed' });
    expect(patch.payments.map(p => p.id)).toEqual(['a', 'b']);
    expect(patch.payments[0]).toMatchObject({ id: 'a', date: '2026-09-03', amount: '30.00', currency: 'EUR', method: 'CASH', source: 'CASH', cashBookId: 'cb1', note: 'Fixed' });
    expect(patch.status).toBe('PARTIALLY_PAID');
    const credit = doc({ payable: '-50.00', payments: [{ id: 'r', date: '2026-09-01', amount: '-50.00', currency: 'EUR', method: 'TRANSFER', source: 'MANUAL' }] });
    expect(replacePayment(credit, 'r', { date: '2026-09-01', amount: '50', method: 'CARD' }).payments[0].amount).toBe('-50.00');
    expect(() => replacePayment(d, 'nope', { date: '2026-09-01', amount: '1' })).toThrow(expect.objectContaining({ code: 'BANK_PAYMENT_NOT_FOUND' }));
  });

  it('24. a movement confirms a payment recorded by hand instead of paying twice', () => {
    const d = doc({ kind: 'RECEIVED_INVOICE', status: 'PAID', vs: '202601936', seller: { name: 'Realna podpora s.r.o.' }, payable: '36.90',
      payments: [{ id: 'hand', date: '2026-10-15', amount: '36.90', currency: 'EUR', method: 'TRANSFER', source: 'MANUAL', bankTxId: null }] });
    const out = tx({ id: 'tx9', date: '2026-10-01', amount: '-36.90', vs: '202601936', counterpartyName: 'Realna podpora s.r.o.' });
    const [best] = matchBankTx(out, [d]);
    expect(best).toMatchObject({ docId: d.id, confidence: 100, recorded: true, allocations: [{ docId: d.id, amount: '36.90', paymentId: 'hand' }] });
    expect(best.reasons).toContain('RECORDED');
    const applied = applyMatch(out, best, [d]);
    expect(applied.documents[0].patch.payments).toEqual([expect.objectContaining({ id: 'hand', bankTxId: 'tx9', date: '2026-10-01', source: 'MANUAL' })]);
    expect(applied.documents[0].patch.status).toBe('PAID');
    const linked = { ...d, ...applied.documents[0].patch };
    expect(matchBankTx({ ...out, id: 'tx10' }, [linked])).toEqual([]);
    const undone = unapplyMatch(out, [linked]);
    expect(undone.documents[0].patch.payments).toEqual([expect.objectContaining({ id: 'hand', bankTxId: null })]);
  });

  it('25. a recorded payment needs the exact amount and is claimed by one line of a statement', () => {
    const d = doc({ kind: 'RECEIVED_INVOICE', status: 'PAID', vs: '777', seller: { name: 'X' }, payable: '50.00',
      payments: [{ id: 'hand', date: '2026-10-15', amount: '50.00', currency: 'EUR', method: 'CARD', source: 'MANUAL', bankTxId: null }] });
    expect(matchBankTx(tx({ amount: '-49.00', vs: '777' }), [d]).filter(p => p.recorded)).toEqual([]);
    const lines = [tx({ id: 'a', amount: '-50.00', vs: '777' }), tx({ id: 'b', date: '2026-10-06', amount: '-50.00', vs: '777' })];
    const results = matchStatement(lines, [d]);
    expect(results[0].preselected).toMatchObject({ recorded: true });
    expect(results[1].proposals.filter(p => p.recorded)).toEqual([]);
  });

  it('26. a card payment matches its document by amount and date, not by the shop name', () => {
    const receipt = doc({ kind: 'RECEIVED_INVOICE', status: 'PAID', vs: '1202626490', issueDate: '2026-09-01', seller: { name: 'Seyfor Slovensko, a.s.' }, payable: '7.26',
      payments: [{ id: 'card', date: '2026-09-11', amount: '7.26', currency: 'EUR', method: 'CARD', source: 'MANUAL', bankTxId: null }] });
    const later = doc({ kind: 'RECEIVED_INVOICE', status: 'PAID', issueDate: '2026-10-01', seller: { name: 'Seyfor Slovensko, a.s.' }, payable: '7.26',
      payments: [{ id: 'card2', date: '2026-10-01', amount: '7.26', currency: 'EUR', method: 'CARD', source: 'MANUAL', bankTxId: null }] });
    const pos = tx({ id: 'pos', date: '2026-09-03', amount: '-7.26', counterpartyName: 'GOPAY *IDOKLAD.SK', message: 'POS nákup' });
    const [best, ...rest] = matchBankTx(pos, [receipt, later]);
    expect(best).toMatchObject({ docId: receipt.id, confidence: 90, recorded: true, reason: 'CARD_AMOUNT', allocations: [{ paymentId: 'card' }] });
    expect(rest.map(p => p.docId)).not.toContain(later.id);
    // A transfer with a counter account is no card payment.
    expect(matchBankTx({ ...pos, counterpartyIban: 'SK1109000000000630964920' }, [receipt])).toEqual([]);
  });

  it('27. cash from a cash machine goes to the cash book, a deposit comes from it', () => {
    const open = doc({ kind: 'RECEIVED_INVOICE', vs: '1', payable: '200.00' });
    expect(matchBankTx(tx({ amount: '-200.00', message: 'Výber z bankomatu, Bratislava', counterpartyName: 'TB Lamac' }), [open]))
      .toEqual([expect.objectContaining({ kind: 'CASH_TRANSFER', transfer: 'WITHDRAWAL', confidence: 100, docIds: [] })]);
    expect(matchBankTx(tx({ amount: '500.00', message: 'Vklad hotovosti cez bankomat' }), [open])[0]).toMatchObject({ transfer: 'DEPOSIT' });
    expect(matchBankTx(tx({ amount: '-200.00', vs: '1', message: 'Úhrada' }), [open])[0].kind).not.toBe('CASH_TRANSFER');
  });

  it('23. refuses payments in another currency and empty amounts', () => {
    const d = doc();
    expect(() => addPayment(d, { ...makePayment(d, { date: '2026-10-05', amount: '5' }), currency: 'CZK' })).toThrow(expect.objectContaining({ code: 'BANK_PAYMENT_CURRENCY_MISMATCH' }));
    expect(() => makePayment(d, { date: '2026-10-05', amount: '0' })).toThrow(expect.objectContaining({ code: 'AMOUNT_INVALID' }));
    expect(() => applyMatch({ date: '2026-10-05' }, { allocations: [] }, [])).toThrow(expect.objectContaining({ code: 'BANK_TX_NOT_STORED' }));
  });
});
