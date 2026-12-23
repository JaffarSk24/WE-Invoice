// The bank line of a receipt some items of which were left out: the card paid the whole receipt, the line pays its counted
// part. Invented shop and amounts.
import { describe, it, expect } from 'vitest';
import { applyMatch } from '../apply.js';
import { matchBankTx, matchStatement, PRESELECT_FROM } from './index.js';

const partly = (over = {}) => ({
  id: 'r1', kind: 'EXPENSE_RECEIPT', status: 'PROCESSED', currency: 'EUR', issueDate: '2026-11-10', number: 'O-1', seller: { name: 'Vymyslený obchod s.r.o.' },
  totals: { gross: '66.08', payable: '66.08' }, payments: [], inbox: { items: { paid: '72.40', rows: [], left: [], confirmedAt: '2026-11-10T11:00:00Z' } }, ...over
});
const line = (over = {}) => ({
  id: 't1', accountId: 'ba1', date: '2026-11-11', amount: '-72.40', currency: 'EUR', bankTxCode: { domain: 'PMNT', family: 'CCRD', subFamily: 'POSD' }, importKey: 'k1', ...over
});

describe('a receipt with items left out', () => {
  it('is proposed for that line of the whole paid amount, which pays the counted part', () => {
    const [best] = matchBankTx(line({ amount: '-72.40' }), [partly({ paymentMethod: 'CARD' })]);
    expect(best).toMatchObject({ docId: 'r1', reason: 'CARD_AMOUNT', kind: 'OVERPAID', difference: '6.32', allocations: [{ docId: 'r1', amount: '66.08' }] });
    const [other] = matchBankTx(line({ amount: '-66.08' }), [partly({ paymentMethod: 'CARD' })]);
    expect(other).toMatchObject({ kind: 'EXACT', allocations: [{ docId: 'r1', amount: '66.08' }] });
    expect(other.confidence).toBeLessThan(PRESELECT_FROM);
    expect(matchBankTx(line({ amount: '-70.00' }), [partly({ paymentMethod: 'CARD' })])).toEqual([]);
  });

  it('is not taken by an earlier line of the counted amount, another purchase', () => {
    const lines = [line({ amount: '-66.08' }), line({ id: 't2', amount: '-72.40' })];
    const picked = matchStatement(lines, [partly({ paymentMethod: 'CARD' })]).map(r => r.preselected?.docId ?? null);
    expect(picked).toEqual([null, 'r1']);
  });

  it('confirms the counted part the user recorded by hand', () => {
    const paid = partly({ paymentMethod: 'CARD', status: 'PAID', payments: [{ id: 'p1', date: '2026-11-10', amount: '66.08', currency: 'EUR', method: 'CARD', source: 'MANUAL', bankTxId: null }] });
    const tx = line({ id: 't2', amount: '-72.40' });
    const [best] = matchBankTx(tx, [paid]);
    expect(best).toMatchObject({ recorded: true, allocations: [{ docId: 'r1', amount: '66.08', paymentId: 'p1' }] });
    const { documents } = applyMatch(tx, best, [paid]);
    expect(documents[0].patch).toMatchObject({ status: 'PAID', payments: [{ id: 'p1', amount: '66.08', bankTxId: 't2' }] });
  });
});
