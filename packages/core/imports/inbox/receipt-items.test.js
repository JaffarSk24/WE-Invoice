// The items of an eKasa receipt: what is counted, what is left out, and the
// totals of the counted part. Invented seller, names and amounts.
import { describe, it, expect } from 'vitest';
import { recognizeEkasaReceipt } from './recognize-qr.js';
import { draftFromRecognition } from './draft.js';
import { learnFromPurchases } from './receipt-learning.js';
import { sum, round, add } from '../../money/index.js';
import {
  withReceiptItems, setReceiptItem, setAllReceiptItems, setSureReceiptItems, confirmReceiptItems, receiptItemsAsk, receiptItemsAllOff, receiptItemsBelowZero,
  receiptPaidTotal, receiptLeftOut, dropReceiptItems
} from './receipt-items.js';

const company = (over = {}) => ({ name: 'Test s.r.o.', ico: '87654321', vatMode: 'PAYER', taxpayerType: 'PO', ...over });
const item = (name, price, vatRate = '23', qty = '1') => ({ name, qty, price, vatRate });
const total = (items) => round(sum(items.map(i => i.price)), 2);
const recognition = (items, sum_ = total(items)) => recognizeEkasaReceipt({
  receiptId: 'O-00000000000000000000000000000ABC', issuedAt: '2026-11-10T10:15:00+01:00',
  seller: { name: 'Vymyslená pumpa s.r.o.', ico: '12345678', dic: '2012345678', icDph: 'SK2012345678' }, items, totals: { total: sum_ }
});
const draft = (items, sum_) => ({ id: 'r1', ...draftFromRecognition(recognition(items, sum_), { company: company(), today: '2026-11-10' }) });
const ready = (items, options) => withReceiptItems(draft(items), options);
const onNames = (doc) => doc.inbox.items.rows.filter(r => r.on).map(r => r.name);
const idOf = (doc, name) => doc.inbox.items.rows.find(r => r.name === name).id;
const amounts = (doc) => [doc.totals.net, doc.totals.vat, doc.totals.gross];

const FUEL = [item('NATURAL 95', '66.08'), item('TYCINKA MUSLI', '2.29', '19'), item('CAJ LADOVY 0,5L', '2.29', '19'), item('CUKRIKY MENTOL', '1.59'), item('ZALOH FLASA PET', '0.15', '0')];

describe('withReceiptItems', () => {
  it('counts the fuel and leaves out the snacks and the bottle deposit', () => {
    const doc = ready(FUEL);
    expect(onNames(doc)).toEqual(['NATURAL 95']);
    expect(amounts(doc)).toEqual(['53.72', '12.36', '66.08']);
    expect(doc.totals.payable).toBe('66.08');
    expect(doc.totals.breakdown).toEqual([{ category: 'S', rate: '23', base: '53.72', vat: '12.36' }]);
    expect([receiptPaidTotal(doc), receiptLeftOut(doc)]).toEqual(['72.40', '6.32']);
    expect(doc.inbox.items.rows.map(r => r.reason)).toEqual([null, 'FOOD', 'DRINK', 'FOOD', 'DEPOSIT']);
    expect(doc.inbox.items.left).toHaveLength(4);
    expect(doc.lines).toHaveLength(1);
    expect(receiptItemsAsk(doc)).toBe(true);
  });

  it('counts only the material of a building shop receipt with groceries', () => {
    const doc = ready([item('CEMENT 25KG', '12.00', '23', '2'), item('PIVO 0,5L', '2.40', '23', '2'), item('BROKOLICA KG', '1.80', '19'), item('SKRUTKY 4X40', '5.10')]);
    expect(onNames(doc)).toEqual(['CEMENT 25KG', 'SKRUTKY 4X40']);
    expect(doc.totals.gross).toBe('17.10');
    expect(receiptLeftOut(doc)).toBe('4.20');
  });

  it('leaves another document, one read from text and one sorted already as it is', () => {
    const doc = draft(FUEL);
    for (const over of [{ kind: 'RECEIVED_INVOICE' }, { status: 'PROCESSED' }, { lines: [] }, { inbox: { ...doc.inbox, sources: { lines: 'ocr' } } }, { inbox: null }]) {
      const other = { ...doc, ...over };
      expect(withReceiptItems(other)).toBe(other);
    }
    const sorted = withReceiptItems(doc);
    expect(withReceiptItems(sorted)).toBe(sorted);
  });

  it('does not change the document it was given', () => {
    const doc = draft(FUEL);
    const before = JSON.stringify(doc);
    setAllReceiptItems(withReceiptItems(doc), true);
    expect(JSON.stringify(doc)).toBe(before);
  });

  it('keeps a receipt of sure items whole and asks nothing', () => {
    const doc = ready([item('NAFTA MOTOROVA', '50.00'), item('ADBLUE 10L', '12.90')]);
    expect(receiptItemsAsk(doc)).toBe(false);
    expect(doc.totals).toEqual(draft([item('NAFTA MOTOROVA', '50.00'), item('ADBLUE 10L', '12.90')]).totals);
    expect(receiptLeftOut(doc)).toBe('0.00');
  });

  it('puts the cent of a price rounded per piece on the line it belongs to', () => {
    const doc = ready([item('SKRUTKY 3X16', '1.00', '23', '300'), item('ROZOK', '0.40', '19', '4')]);
    expect(doc.inbox.items.rows.map(r => r.gross)).toEqual(['1.00', '0.40']);
    expect(doc.totals.gross).toBe('1.00');
  });
});

describe('switching items', () => {
  it('gives exactly the whole receipt with everything on, whatever was switched before', () => {
    const whole = draft(FUEL);
    let doc = withReceiptItems(whole);
    for (const name of ['CAJ LADOVY 0,5L', 'ZALOH FLASA PET', 'TYCINKA MUSLI']) doc = setReceiptItem(doc, idOf(doc, name), true);
    doc = setReceiptItem(doc, idOf(doc, 'NATURAL 95'), false);
    doc = setAllReceiptItems(doc, true);
    expect(doc.totals).toEqual(whole.totals);
    expect(doc.lines).toEqual(whole.lines);
  });

  it('keeps a rate row nobody touched and computes the others from the rest', () => {
    let doc = ready(FUEL);
    doc = setReceiptItem(doc, idOf(doc, 'CAJ LADOVY 0,5L'), true);
    expect(doc.lines.map(l => l.name)).toEqual(['NATURAL 95', 'CAJ LADOVY 0,5L']);
    expect(doc.totals.breakdown).toEqual([{ category: 'S', rate: '23', base: '53.72', vat: '12.36' }, { category: 'S', rate: '19', base: '1.92', vat: '0.37' }]);
    expect(add(doc.totals.net, doc.totals.vat)).toBe('68.37');
    expect([doc.totals.gross, receiptLeftOut(doc)]).toEqual(['68.37', '4.03']);
  });

  it('has nothing counted with everything off, and only the sure ones again after', () => {
    const doc = setAllReceiptItems(ready(FUEL), false);
    expect([...amounts(doc), doc.totals.breakdown, doc.lines]).toEqual(['0.00', '0.00', '0.00', [], []]);
    expect(receiptItemsAllOff(doc)).toBe(true);
    expect(receiptLeftOut(doc)).toBe('72.40');
    expect(amounts(setSureReceiptItems(doc))).toEqual(['53.72', '12.36', '66.08']);
  });

  it('clears the confirmation with every change', () => {
    const doc = confirmReceiptItems(ready(FUEL), '2026-11-10T11:00:00.000Z');
    expect(receiptItemsAsk(doc)).toBe(false);
    expect(receiptItemsAsk(setReceiptItem(doc, idOf(doc, 'NATURAL 95'), true))).toBe(true);
    expect(receiptItemsAsk(setAllReceiptItems(doc, true))).toBe(true);
  });

  it('drops the items when the amounts were typed by hand', () => {
    const doc = dropReceiptItems(ready(FUEL));
    expect(doc.inbox.items).toBeUndefined();
    expect([receiptPaidTotal(doc), receiptLeftOut(doc)]).toEqual(['66.08', '0.00']);
  });
});

describe('discounts', () => {
  it('go with the item before them, or with the one they name', () => {
    const doc = ready([item('NATURAL 95', '66.08'), item('CUKRIKY MENTOL', '1.59'), item('ZLAVA', '-0.50')]);
    expect(onNames(doc)).toEqual(['NATURAL 95']);
    expect(doc.totals.gross).toBe('66.08');
    expect(receiptLeftOut(doc)).toBe('1.09');
    const on = setReceiptItem(doc, idOf(doc, 'ZLAVA'), true);
    expect(onNames(on)).toEqual(['NATURAL 95', 'CUKRIKY MENTOL', 'ZLAVA']);
    const named = ready([item('NATURAL 95', '66.08'), item('CUKRIKY MENTOL', '1.59'), item('ZLAVA NATURAL 95', '-2.00')]);
    expect(named.totals.gross).toBe('64.08');
  });

  it('of the whole receipt never let more be counted than was paid', () => {
    const doc = ready([item('NATURAL 95', '66.08'), item('CUKRIKY MENTOL', '1.59'), item('KUPON', '-5.00')]);
    expect(onNames(doc)).toEqual(['NATURAL 95', 'KUPON']);
    expect([doc.totals.gross, receiptPaidTotal(doc), receiptLeftOut(doc)]).toEqual(['61.08', '62.67', '1.59']);
    expect(receiptItemsAllOff(setReceiptItem(doc, idOf(doc, 'NATURAL 95'), false))).toBe(true);
  });

  it('on the groceries do not eat the cost of the material', () => {
    const groceries = [item('MLIEKO', '3.00', '19'), item('ROZOK', '2.00', '19'), item('JOGURT', '2.00', '19'), item('SKRUTKY 4X40', '3.50')];
    for (const rate of ['19', '23']) {
      const doc = ready([...groceries, item('KUPON', '-5.00', rate)]);
      expect([onNames(doc), doc.totals.gross, receiptLeftOut(doc)]).toEqual([['SKRUTKY 4X40'], '3.50', '2.00']);
      expect(setAllReceiptItems(doc, true).totals.gross).toBe('5.50');
    }
    const larger = ready([item('MLIEKO', '90.00', '19'), item('MOTOROVY OLEJ', '10.00'), item('ZLAVA', '-20.00', '19')]);
    expect([larger.totals.gross, receiptLeftOut(larger)]).toEqual(['10.00', '70.00']);
  });

  it('go to an item of their own VAT rate', () => {
    const doc = ready([item('NATURAL 95', '50.00'), item('MLIEKO', '10.00', '19'), item('ZLAVA', '-1.00'), item('ZLAVA', '-2.00', '19')]);
    expect(doc.inbox.items.rows.map(r => r.on)).toEqual([true, false, true, false]);
    expect(doc.totals.breakdown).toEqual([{ category: 'S', rate: '23', base: '39.84', vat: '9.16' }]);
    expect(receiptLeftOut(doc)).toBe('8.00');
  });

  it('of more than the counted items cost make no purchase of the counted part', () => {
    const doc = ready([item('NATURAL 95', '50.00'), item('ROZOK', '3.00'), item('POUKAZKA', '-52.00')]);
    expect([doc.totals.gross, receiptPaidTotal(doc), receiptItemsBelowZero(doc)]).toEqual(['-2.00', '1.00', true]);
    const all = setAllReceiptItems(doc, true);
    expect([all.totals.gross, receiptItemsBelowZero(all)]).toEqual(['1.00', false]);
  });

  it('leave a receipt of returned goods alone, and a row of 0.00 asks nothing', () => {
    const back = draft([item('VYKUP OBALOV', '-2.00', '0')]);
    expect(withReceiptItems(back)).toBe(back);
    const doc = ready([item('NATURAL 95', '66.08'), item('VERNOSTNA KARTA', '0.00')]);
    expect(receiptItemsAsk(doc)).toBe(false);
    expect(doc.totals.gross).toBe('66.08');
    const food = ready([item('MLIEKO', '2.00', '19'), item('VERNOSTNA KARTA', '0.00')]);
    expect(receiptItemsAllOff(food)).toBe(true);
    expect(setAllReceiptItems(food, true).lines).toHaveLength(2);
  });
});

describe('what the receipts teach', () => {
  const stored = (doc, id, at) => ({ ...confirmReceiptItems(doc, at), id, status: 'PROCESSED' });

  it('counts an unknown item once confirmed, never food, however often confirmed', () => {
    const items = [item('BLBKOVINA XJ', '9.99'), item('CAJ LADOVY 0,5L', '2.29')];
    const first = ready(items);
    expect(onNames(first)).toEqual([]);
    const documents = [1, 2, 3].map(n => stored(setAllReceiptItems(first, true), `d${n}`, `2026-11-1${n}T10:00:00.000Z`));
    const doc = ready(items, { learned: learnFromPurchases({ documents }) });
    expect(onNames(doc)).toEqual(['BLBKOVINA XJ']);
    expect(doc.inbox.items.rows[1].reason).toBe('DRINK');
  });
});
