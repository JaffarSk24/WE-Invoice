// The parts of the price of a purchase for a car also used otherwise
// (car-cost.js): what is a tax expense and what is not, on invented amounts.
import { describe, it, expect } from 'vitest';
import { carCostParts, plainCarCostParts } from './car-cost.js';

const car = (share = '50') => ({ vehicle: { category: 'M1', kind: 'RUNNING', use: 'MIXED' }, businessShare: share, by: 'CAR_USE' });
const line = (id, net, vatDeduction) => ({ id, name: id, qty: '1', unitPrice: net, vatRate: '23', vatCategory: 'S', ...(vatDeduction ? { vatDeduction } : {}) });
const doc = (lines, net, vat, gross, extra = {}) => ({
  kind: 'EXPENSE_RECEIPT', taxDate: '2026-03-05', currency: 'EUR', inbox: { carUsed: 'SHARED' }, lines,
  totals: { net, vat, gross, breakdown: [{ category: 'S', rate: '23', base: net, vat }] }, ...extra
});

describe('the parts of the price of a payer', () => {
  it('at half: the half less its tax is the cost', () => {
    const d = doc([line('fuel', '100.00', car())], '100.00', '23.00', '123.00');
    expect(carCostParts(d, { amount: '123.00', deductibleVat: '11.50' })).toEqual({ cost: '50.00', notCost: '61.50' });
  });

  it('at 80 %: that share of the price without tax, the tax not deducted is no cost', () => {
    const d = doc([line('fuel', '100.00', car('80'))], '100.00', '23.00', '123.00');
    expect(carCostParts(d, { amount: '123.00', deductibleVat: '11.50' })).toEqual({ cost: '80.00', notCost: '31.50' });
  });

  it('leaves the other goods of the purchase whole', () => {
    const d = doc([line('fuel', '100.00', car()), line('toner', '5.00')], '105.00', '24.15', '129.15');
    expect(carCostParts(d, { amount: '129.15', deductibleVat: '12.65' })).toEqual({ cost: '55.00', notCost: '61.50' });
  });

  it('gives a credit note the same parts with its own sign', () => {
    const d = doc([line('fuel', '100.00', car())], '100.00', '23.00', '123.00', { kind: 'RECEIVED_CREDIT_NOTE' });
    expect(carCostParts(d, { amount: '-123.00', deductibleVat: '-11.50' })).toEqual({ cost: '-50.00', notCost: '-61.50' });
  });

  it('says nothing of a purchase without a car, or with a share it cannot read', () => {
    expect(carCostParts(doc([line('toner', '5.00')], '5.00', '1.15', '6.15'), { amount: '6.15', deductibleVat: '1.15' })).toBeNull();
    expect(carCostParts(doc([line('fuel', '100.00', { businessShare: '120' })], '100.00', '23.00', '123.00'), { amount: '123.00', deductibleVat: '23.00' })).toBeNull();
  });
});

describe('the parts of the price of a unit that pays no VAT', () => {
  it('splits the whole price by the share', () => {
    const d = doc([line('fuel', '100.00', car('80'))], '100.00', '23.00', '123.00');
    expect(plainCarCostParts(d, '123.00')).toEqual({ cost: '98.40', notCost: '24.60' });
    expect(plainCarCostParts(doc([line('toner', '5.00')], '5.00', '1.15', '6.15'), '6.15')).toBeNull();
  });
});
