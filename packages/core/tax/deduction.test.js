// Limits of the VAT deduction on invented data: a passenger car at half
// (§ 85n), the ratio of partly business use (§ 49 ods. 5), and how both show
// in the VAT return, the control statement and the records.
import { describe, it, expect } from 'vitest';
import { vatRecords } from './records.js';
import { buildVatReturn } from './vat-return.js';
import { buildKv } from './kv.js';
import { lineFactor } from './deduction.js';

const company = { id: 'c', name: 'Firma', vatMode: 'PAYER', vatPeriod: 'MONTH', icDph: 'SK2020123457', address: { country: 'SK' }, closedPeriods: [] };
const me = { name: 'Firma', icDph: 'SK2020123457', address: { country: 'SK' } };
const supplier = { name: 'Dodavatel', icDph: 'SK2020999999', address: { country: 'SK' } };

let n = 0;
const line = (price, extra = {}) => ({ id: `l${++n}`, name: 'X', qty: '1', unitPrice: price, vatRate: '23', vatCategory: 'S', ...extra });
const purchase = (date, lines) => ({
  id: `p${++n}`, kind: 'RECEIVED_INVOICE', status: 'RECEIVED', number: `P${n}`, issueDate: date, taxDate: date, receivedDate: date, currency: 'EUR',
  seller: supplier, buyer: me, payments: [], links: [], lines
});
const car = (extra = {}) => ({ vatDeduction: { vehicle: { category: 'M1', kind: 'PURCHASE', use: 'MIXED', ...extra } } });
const row = (vr, key) => vr.rows.find(r => r.key === key)?.amount;

describe('passenger car at half (§ 85n)', () => {
  it('deducts half of a car bought in 2026 and leaves the rest to the cost', () => {
    const records = vatRecords([purchase('2026-03-05', [line('20000.00', car())])], '2026-03', company);
    const [entry] = records.entries;
    expect(entry.vat).toBe('4600.00');
    expect(entry.deductible).toBe('2300.00');
    expect(entry.limit).toMatchObject({ nonDeductible: '2300.00', share: '0.5000' });
    expect(records.totals.deductibleVat).toBe('2300.00');
    const vr = buildVatReturn(records, { company });
    expect(row(vr, 'deduction.STANDARD')).toBe('2300.00');
    expect(row(vr, 'ofWhich.domestic.STANDARD')).toBe('2300.00');
    expect(vr.amounts.excessDeduction).toBe('2300.00');
  });

  it('weights a document of a car and an ordinary line by their tax', () => {
    const records = vatRecords([purchase('2026-03-05', [line('20000.00', car()), line('1000.00')])], '2026-03', company);
    expect(records.entries[0].deductible).toBe('2530.00');
    expect(records.entries[0].limit.nonDeductible).toBe('2300.00');
  });

  it('leaves the taxi, the driving school, the demo car and a short lease whole', () => {
    for (const extra of [{ use: 'TAXI' }, { use: 'DRIVING_SCHOOL' }, { use: 'DEMO' }, { use: 'RENTAL' }, { kind: 'SHORT_TERM_LEASE' }]) {
      const [entry] = vatRecords([purchase('2026-03-05', [line('20000.00', car(extra))])], '2026-03', company).entries;
      expect(entry.deductible, JSON.stringify(extra)).toBe('4600.00');
    }
  });

  it('keeps the exclusive business use whole only with the records', () => {
    const [kept] = vatRecords([purchase('2026-03-05', [line('20000.00', car({ use: 'EXCLUSIVE_BUSINESS', records: true }))])], '2026-03', company).entries;
    expect(kept.deductible).toBe('4600.00');
    const without = vatRecords([purchase('2026-03-05', [line('20000.00', car({ use: 'EXCLUSIVE_BUSINESS' }))])], '2026-03', company);
    expect(without.entries[0].deductible).toBe('2300.00');
    expect(without.problems.map(p => p.code)).toContain('DEDUCTION_VEHICLE_RECORDS_MISSING');
  });

  it('limits a lease and the running costs, and stops after 30 June 2028 and for other categories', () => {
    const at = (date, extra) => vatRecords([purchase(date, [line('1000.00', car(extra))])], date.slice(0, 7), company).entries[0].deductible;
    expect(at('2026-03-05', { kind: 'LEASE' })).toBe('115.00');
    expect(at('2026-03-05', { kind: 'RUNNING' })).toBe('115.00');
    expect(at('2028-06-30', {})).toBe('115.00');
    expect(at('2028-07-01', {})).toBe('230.00');
    expect(at('2025-12-31', {})).toBe('230.00');
    expect(at('2026-03-05', { category: 'N1' })).toBe('230.00');
  });

  it('does not touch a line that says nothing', () => {
    const [entry] = vatRecords([purchase('2026-03-05', [line('1000.00')])], '2026-03', company).entries;
    expect(entry.deductible).toBe('230.00');
    expect(entry.limit).toBeUndefined();
  });
});

describe('ratio of partly business use (§ 49 ods. 5)', () => {
  it('deducts the business share of a line', () => {
    const [entry] = vatRecords([purchase('2026-03-05', [line('1000.00', { vatDeduction: { businessShare: '70' } })])], '2026-03', company).entries;
    expect(entry.deductible).toBe('161.00');
    expect(entry.limit.nonDeductible).toBe('69.00');
  });

  it('refuses a share over 100 and ignores the share for a limited car', () => {
    const bad = vatRecords([purchase('2026-03-05', [line('1000.00', { vatDeduction: { businessShare: '120' } })])], '2026-03', company);
    expect(bad.problems.map(p => p.code)).toContain('DEDUCTION_SHARE_INVALID');
    const both = vatRecords([purchase('2026-03-05', [line('1000.00', { vatDeduction: { businessShare: '70', vehicle: { category: 'M1' } } })])], '2026-03', company);
    expect(both.entries[0].deductible).toBe('115.00');
    expect(both.problems.map(p => p.code)).toContain('DEDUCTION_RATIO_IGNORED');
    // On the running costs the share is the one of the cost, not of the tax, so there is nothing to warn about.
    const running = vatRecords([purchase('2026-03-05', [line('1000.00', { vatDeduction: { businessShare: '70', vehicle: { category: 'M1', kind: 'RUNNING' } } })])], '2026-03', company);
    expect(running.entries[0].deductible).toBe('115.00');
    expect(running.problems.map(p => p.code)).not.toContain('DEDUCTION_RATIO_IGNORED');
  });

  it('reads the factor of a line directly', () => {
    expect(lineFactor({ vatDeduction: { businessShare: '25' } }, '2026-01-01').factor).toBe('0.25');
    expect(lineFactor({}, '2026-01-01').factor).toBe('1');
  });
});

describe('the control statement', () => {
  const running = { vatDeduction: { vehicle: { category: 'M1', kind: 'RUNNING', use: 'MIXED' }, businessShare: '50', by: 'CAR_USE' } };
  const kv = (docs) => buildKv(vatRecords(docs, '2026-03', company), { company });

  it('states the whole tax and the half deducted in B.2', () => {
    const [row] = kv([purchase('2026-03-05', [line('100.00', running)])]).sections.B2;
    expect(row).toMatchObject({ base: '100.00', vat: '23.00', deductible: '11.50' });
  });

  it('counts the half of a simplified receipt in B.3', () => {
    const receipt = { ...purchase('2026-03-05', [line('100.00', running)]), kind: 'EXPENSE_RECEIPT', simplified: true };
    expect(kv([receipt]).sections.B3.total).toMatchObject({ base: '100.00', vat: '23.00', deductible: '11.50' });
  });

  it('takes back the half with a credit note: C.2 and row 28', () => {
    const note = { ...purchase('2026-03-06', [line('100.00', running)]), kind: 'RECEIVED_CREDIT_NOTE', links: [{ kind: 'CORRECTS', number: 'P1' }] };
    const records = vatRecords([note], '2026-03', company);
    expect(records.entries.map(e => [e.vat, e.deductible])).toEqual([['-23.00', '-11.50']]);
    const vr = buildVatReturn(records, { company });
    expect(vr.rows.find(r => r.row === 'r28').amount).toBe('11.50');
    expect(vr.amounts.ownLiability).toBe('11.50');
  });
});
