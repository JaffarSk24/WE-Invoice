// The use of the company's car put on the lines of a waiting purchase (car-use.js). Invented data.
import { describe, it, expect } from 'vitest';
import { withCarUse, carUseAsk, setCarUse, carLines, carUseOf, carCostShare, carItemOf, splitRebuiltLines } from './car-use.js';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { SCHEMAS } from '../schema/index.js';

const line = (id, name, over = {}) => ({ id, kind: 'ITEM', name, qty: '1', unitPrice: '10.00', vatRate: '23', vatCategory: 'S', ...over });
const receipt = (lines, over = {}) => ({ id: 'r', kind: 'EXPENSE_RECEIPT', status: 'TO_PROCESS', lines, inbox: { sources: { lines: 'ekasa' } }, ...over });
const SHARED = { carUse: { kind: 'SHARED', costShare: '50' } };
const VEHICLE = { vehicle: { category: 'M1', kind: 'RUNNING', use: 'MIXED' }, businessShare: '50', by: 'CAR_USE' };

describe('withCarUse', () => {
  it('gives the lines of a car the deduction of the setting and leaves the others', () => {
    const doc = withCarUse(receipt([line('a', 'NATURAL 95'), line('b', 'LEPIACA PASKA'), line('c', 'PARKOVNE')]), SHARED);
    expect(doc.lines.map(l => l.vatDeduction)).toEqual([VEHICLE, undefined, VEHICLE]);
    expect(doc.inbox.carUsed).toBe('SHARED');
    expect(withCarUse(doc, SHARED)).toBe(doc);
  });

  it('gives it to an item left out too, so it holds when the user puts it back', () => {
    const doc = withCarUse(receipt([], { inbox: { sources: { lines: 'ekasa' }, items: { left: [line('a', 'NATURAL 95')] } } }), SHARED);
    expect(doc.inbox.items.left[0].vatDeduction).toEqual(VEHICLE);
  });

  it('never touches what the user set, nor a purchase already processed', () => {
    for (const own of [{ businessShare: '70' }, { by: 'USER' }]) expect(withCarUse(receipt([line('a', 'NATURAL 95', { vatDeduction: own })]), SHARED).lines[0].vatDeduction).toEqual(own);
    const done = receipt([line('a', 'NATURAL 95')], { status: 'PROCESSED' });
    expect(withCarUse(done, SHARED)).toBe(done);
    expect(setCarUse(done, { kind: 'NOT_PASSENGER' })).toBe(done);
  });

  it('gives a discount to the car when all the other lines are of the car, and leaves it on a mixed receipt it cannot place', () => {
    const lower = line('z', 'ZLAVA', { unitPrice: '-1.00' });
    expect(withCarUse(receipt([line('a', 'NATURAL 95'), lower]), SHARED).lines[1].vatDeduction).toEqual(VEHICLE);
    expect(withCarUse(receipt([line('a', 'NATURAL 95'), line('b', 'LEPIACA PASKA'), lower]), SHARED).lines[2].vatDeduction).toBeUndefined();
  });

  it('takes the deduction away with the setting', () => {
    const doc = withCarUse(receipt([line('a', 'NATURAL 95')]), SHARED);
    const van = withCarUse(doc, { carUse: { kind: 'NOT_PASSENGER' } });
    expect(van.lines[0].vatDeduction).toBeUndefined();
    expect(van.inbox.carUsed).toBe('NOT_PASSENGER');
  });
});

describe('the question about the car', () => {
  it('stands while nobody answered, and only on a receipt with a line of a car', () => {
    const fuel = receipt([line('a', 'NATURAL 95')]);
    expect([carUseAsk(fuel, {}), carUseAsk(fuel, { carUse: { kind: 'ASK' } }), carUseAsk(fuel, SHARED), carUseAsk(receipt([line('b', 'LEPIACA PASKA')]), {})]).toEqual([true, true, false, false]);
    expect(carUseAsk(setCarUse(fuel, SHARED.carUse), { carUse: { kind: 'ASK' } })).toBe(false);
  });

  it('lets the choice on the receipt win over the company, and taking it away brings the company back', () => {
    const doc = withCarUse(setCarUse(receipt([line('a', 'NATURAL 95')]), { kind: 'BUSINESS_RECORDS' }), SHARED);
    expect(doc.lines[0].vatDeduction.vehicle).toMatchObject({ use: 'EXCLUSIVE_BUSINESS', records: true });
    expect(withCarUse(setCarUse(doc, null), SHARED).lines[0].vatDeduction).toEqual(VEHICLE);
    expect(carLines(doc)).toMatchObject([{ id: 'a', item: 'FUEL' }]);
  });
});

describe('the setting', () => {
  it('reads a share with a comma, offers 50 first and refuses more than 100', () => {
    expect([carCostShare('62,5'), carCostShare('101'), carCostShare('x')]).toEqual(['62.5', null, null]);
    expect(carUseOf({ kind: 'SHARED' })).toEqual({ kind: 'SHARED', costShare: '50' });
    expect([carUseOf({ kind: 'SHARED', costShare: '101' }), carUseOf({ kind: 'OTHER' })]).toEqual([null, null]);
  });

  it('is stored with the company and on the purchase, with closed lists', () => {
    const ajv = addFormats(new Ajv2020({ allErrors: true, strict: false }));
    const at = (schema, record) => { const v = ajv.compile(schema); v(record); return (v.errors || []).filter(e => /carUse|vatDeduction/.test(e.instancePath)).length; };
    expect(at(SCHEMAS.Company, SHARED)).toBe(0);
    expect(at(SCHEMAS.Company, { carUse: { kind: 'SOMETHING' } })).toBeGreaterThan(0);
    const doc = setCarUse(receipt([line('a', 'NATURAL 95')]), SHARED.carUse);
    expect(at(SCHEMAS.Document, doc)).toBe(0);
    expect(at(SCHEMAS.Document, receipt([line('a', 'NATURAL 95', { vatDeduction: { by: 'USER' } })]))).toBe(0);
  });
});

describe('a purchase read without its items', () => {
  const invoice = (lines, over = {}) => receipt(lines, { kind: 'RECEIVED_INVOICE', inbox: { sources: { lines: 'pdf' } }, ...over });
  it('is told by its expense category, never against the names of its items', () => {
    const one = invoice([line('a', 'Vymyslená pumpa s.r.o.')], { expenseCategory: 'FUEL' });
    expect(carItemOf(one, one.lines[0])).toBe('FUEL');
    expect([carUseAsk(one, {}), withCarUse(one, SHARED).lines[0].vatDeduction]).toEqual([true, VEHICLE]);
    const two = invoice([line('a', 'Toner'), line('b', 'Papier')], { expenseCategory: 'FUEL' });
    expect(two.lines.map(l => carItemOf(two, l))).toEqual([null, null]);
    const till = receipt([line('a', 'LEPIACA PASKA')], { expenseCategory: 'FUEL' });
    expect(carItemOf(till, till.lines[0])).toBeNull();
  });
});

describe('the lines rebuilt from typed amounts', () => {
  const typed = (unitPrice, vatRate = '23') => [line('n', 'Toner', { unitPrice, vatRate })];
  const bought = withCarUse(receipt([line('a', 'TONER', { unitPrice: '30.00' }), line('b', 'NATURAL 95', { unitPrice: '10.00' })]), SHARED);
  const shown = (list) => list.map(l => [l.name, l.unitPrice, Boolean(l.vatDeduction)]);

  it('keep the car and the other goods apart by the prices they had', () => {
    expect(shown(splitRebuiltLines(bought, typed('80.01')))).toEqual([['NATURAL 95', '20.00', true], ['TONER', '60.01', false]]);
    const done = { ...bought, status: 'PROCESSED' };
    expect(shown(splitRebuiltLines(done, typed('40.00')))).toEqual([['NATURAL 95', '10.00', true], ['TONER', '30.00', false]]);
  });

  it('take a whole rate as the car when only its lines had it', () => {
    const doc = withCarUse(receipt([line('a', 'ROZOK', { vatRate: '19' }), line('b', 'NATURAL 95')]), SHARED);
    expect(shown(splitRebuiltLines(doc, typed('12.00')))).toEqual([['NATURAL 95', '12.00', true]]);
    expect(shown(splitRebuiltLines(doc, typed('12.00', '19')))).toEqual([['ROZOK', '12.00', false]]);
  });

  it('stay as they are without a line of a car, and on a purchase processed before its car was told', () => {
    const rebuilt = typed('12.00');
    expect(splitRebuiltLines(receipt([line('a', 'TONER')]), rebuilt)).toBe(rebuilt);
    expect(splitRebuiltLines(receipt([line('a', 'TONER'), line('b', 'NATURAL 95')], { status: 'PROCESSED' }), rebuilt)).toBe(rebuilt);
  });
});
