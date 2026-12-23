// What the company's own purchases teach about receipt items.
// Invented records.
import { describe, it, expect } from 'vitest';
import { learnFromPurchases } from './receipt-learning.js';
import { itemClass } from './item-class.js';

const invoice = (id, names, over = {}) => ({ id, kind: 'RECEIVED_INVOICE', status: 'PAID', seller: { name: 'Dodávateľ Vymyslený s.r.o.' }, lines: names.map((name, i) => ({ id: `${id}-${i}`, kind: 'ITEM', name })), ...over });
const receipt = (id, at, rows, over = {}) => ({
  id, kind: 'EXPENSE_RECEIPT', status: 'PROCESSED', seller: { name: 'Obchod' },
  lines: rows.filter(r => r[1]).map(([name]) => ({ kind: 'ITEM', name })),
  inbox: { items: { rows: rows.map(([name, on]) => ({ name, on })), left: rows.filter(r => !r[1]).map(([name]) => ({ kind: 'ITEM', name })), confirmedAt: at } }, ...over
});
const by = (records) => { const learned = learnFromPurchases(records); return (name, more = {}) => itemClass(name, { learned, ...more }); };
const SURE = { sure: true, reason: null };
const left = { sure: false, reason: 'LEFT_BEFORE' };
const unknown = { sure: false, reason: 'UNKNOWN' };

describe('decisions on the same item', () => {
  it('follow the last one, whatever the case, the diacritics and the spaces', () => {
    const on = receipt('a', '2026-11-01T10:00:00Z', [['Zvláštnosť  modrá', true]]);
    const off = receipt('b', '2026-11-02T10:00:00Z', [['ZVLASTNOST MODRA', false]]);
    expect(by({ documents: [on] })('ZVLASTNOST MODRA')).toEqual(SURE);
    expect(by({ documents: [on, off] })('Zvláštnosť modrá')).toEqual(left);
    expect(by({ documents: [off, receipt('c', '2026-11-03T10:00:00Z', [['ZVLASTNOST MODRA', true]])] })('ZVLASTNOST MODRA')).toEqual(SURE);
  });

  it('leave out what the lists call sure once the user left it out', () => {
    expect(by({ documents: [receipt('a', '2026-11-01T10:00:00Z', [['NATURAL 95', false]])] })('NATURAL 95')).toEqual(left);
  });

  it('take a deposit after two confirmations in a row, food never', () => {
    const day = (id, n, rows) => receipt(id, `2026-11-0${n}T10:00:00Z`, rows);
    const yes = [['ZALOH FLASA PET', true], ['KAVA ZRNKOVA', true]];
    const once = by({ documents: [day('a', 1, yes)] });
    const twice = by({ documents: [day('a', 1, yes), day('b', 2, yes)] });
    expect(once('ZALOH FLASA PET')).toEqual({ sure: false, reason: 'DEPOSIT' });
    expect(twice('ZALOH FLASA PET')).toEqual(SURE);
    expect(twice('KAVA ZRNKOVA')).toEqual({ sure: false, reason: 'DRINK' });
    expect(by({ documents: [day('a', 1, yes), day('b', 2, [['ZALOH FLASA PET', false]]), day('c', 3, yes)] })('ZALOH FLASA PET').sure).toBe(false);
  });

  it('come from confirmed, processed and live receipts only', () => {
    const rows = [['ZVLASTNOST', false]];
    for (const over of [{ status: 'TO_PROCESS' }, { status: 'CANCELLED' }, { deleted: true }]) {
      expect(by({ documents: [receipt('a', '2026-11-01T10:00:00Z', rows, over)] })('ZVLASTNOST')).toEqual(unknown);
    }
  });
});

describe('names and words of the books', () => {
  it('know the exact name of an earlier purchase, not one left out on it', () => {
    const sees = by({ documents: [invoice('a', ['Zvláštnosť X']), receipt('b', null, [['DIVNOST', false], ['INAKOST', true]])] });
    expect(sees('ZVLASTNOST X')).toEqual(SURE);
    expect(sees('INAKOST')).toEqual(SURE);
    expect(sees('DIVNOST')).toEqual(left);
    expect(by({ documents: [invoice('a', ['Zvláštnosť X'], { status: 'CANCELLED' })] })('ZVLASTNOST X')).toEqual(unknown);
  });

  it('know a word of two different purchases, never of one alone', () => {
    expect(by({ documents: [invoice('a', ['Frobnik velký', 'Frobnik malý'])] })('FROBNIK 12')).toEqual(unknown);
    expect(by({ documents: [invoice('a', ['Frobnik velký']), invoice('b', ['Hlavica frobnik'])] })('FROBNIK 12')).toEqual(SURE);
  });

  it('let no word teach that also stood on something left out', () => {
    const documents = [invoice('a', ['Frobnik velký']), invoice('b', ['Hlavica frobnik']), receipt('c', '2026-11-01T10:00:00Z', [['FROBNIK ZLATY', false]])];
    expect(by({ documents })('FROBNIK 12')).toEqual(unknown);
    expect(by({ documents: [documents[2]] })('FROBNIK 12')).toEqual(left);
  });

  it('learn nothing from generic words nor from the names of the seller and the company', () => {
    const documents = [invoice('a', ['Faktúra november', 'Tovar Vymyslený', 'Gizmoland a']), invoice('b', ['Faktúra november', 'Tovar Vymyslený', 'Gizmoland b'])];
    expect(by({ documents })('NOVEMBER 5')).toEqual(unknown);
    expect(by({ documents })('VYMYSLENY 5')).toEqual(unknown);
    expect(by({ documents })('GIZMOLAND 5', { seller: { name: 'Gizmoland s.r.o.' } })).toEqual(unknown);
    expect(by({ documents })('GIZMOLAND 5', { company: { name: 'Gizmoland s.r.o.' } })).toEqual(unknown);
  });

  it('make nothing sure of a name a till prints for anything, whoever counted it', () => {
    const tills = ['TOVAR', 'TOVAR 23%', 'PLU 12', 'ODD. 1', 'POLOZKA 1', 'NAKUP', 'TOVAR S DPH', '7'];
    const sees = by({ documents: [invoice('a', tills), receipt('b', '2026-11-01T10:00:00Z', tills.map(n => [n, true]))] });
    for (const name of tills) expect(sees(name), name).toEqual(unknown);
    expect(by({ documents: [receipt('b', '2026-11-01T10:00:00Z', [['E10', true], ['TOVAR FROBNIK', true], ['8580001234567', true]])] })('E10')).toEqual(SURE);
    expect(by({ documents: [receipt('b', '2026-11-01T10:00:00Z', [['TOVAR', false]])] })('TOVAR')).toEqual(left);
  });

  it('hold a purchase of a category that lowers no tax for one left out', () => {
    for (const expenseCategory of ['PRIVATE', 'REPRESENTATION', 'FINES']) {
      expect(by({ documents: [invoice('a', ['Zvláštnosť X'], { expenseCategory })] })('ZVLASTNOST X'), expenseCategory).toEqual(left);
    }
    expect(by({ documents: [invoice('a', ['Zvláštnosť X'], { expenseCategory: 'MATERIAL' })] })('ZVLASTNOST X')).toEqual(SURE);
  });

  it('read the purpose of a cash expense that is a cost', () => {
    const voucher = (id, over = {}) => ({ id, kind: 'CASH_OUT', status: 'ISSUED', note: 'Nákup frobnik', lines: [{ kind: 'ITEM', name: 'frobnik', accountingCategory: 'EXPENSE_TAX_MATERIAL' }], ...over });
    expect(by({ documents: [voucher('a'), voucher('b')] })('FROBNIK 12')).toEqual(SURE);
    expect(by({ documents: [voucher('a'), voucher('b', { paysDocId: 'x' })] })('FROBNIK 12')).toEqual(unknown);
    const plain = (id) => voucher(id, { lines: [{ kind: 'ITEM', name: 'frobnik' }] });
    expect(by({ documents: [plain('a'), plain('b')] })('FROBNIK 12')).toEqual(unknown);
  });

  it('teaches nothing without records and does not fail on empty ones', () => {
    expect(by({})('FROBNIK')).toEqual(unknown);
    expect(by({ documents: [null, {}, { kind: 'EXPENSE_RECEIPT', status: 'PROCESSED' }] })('FROBNIK')).toEqual(unknown);
  });
});
