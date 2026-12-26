// The rows of the DPHv25 return after its poučenie: the result rows (32 own
// liability, 33 excess deduction), the correction rows (24, 25, 28) and the
// deduction of tax charged by a domestic supplier (20, 20a, 21). The records
// are built by hand with invented figures.
import { describe, it, expect } from 'vitest';
import { buildVatReturn } from './vat-return.js';

const company = { id: 'c', name: 'Firma', vatMode: 'PAYER', vatPeriod: 'MONTH', icDph: 'SK2020123457', address: { country: 'SK' }, closedPeriods: [] };
let n = 0;
const entry = (fields) => ({ docId: `d${++n}`, number: `F${n}`, kind: 'INVOICE', correction: false, deductible: '0.00', ...fields });
const out = (rate, base, vat, extra = {}) => entry({ direction: 'OUT', treatment: 'DOMESTIC', rate, base, vat, ...extra });
const inn = (rate, base, vat, extra = {}) => entry({ direction: 'IN', treatment: 'DOMESTIC', rate, base, vat, deductible: vat, ...extra });
const build = (entries, ctx = {}) => buildVatReturn({ period: '2026-03', from: '2026-03-01', to: '2026-03-31', entries, problems: [] }, { company, ...ctx });
const row = (vr, r) => vr.rows.find(x => x.row === r)?.amount;

describe('DPHv25 result rows', () => {
  it('writes the own liability to row 32 and the excess deduction to row 33', () => {
    const owe = build([out('23', '1000.00', '230.00'), inn('23', '400.00', '92.00')]);
    expect(row(owe, 'r32')).toBe('138.00');
    expect(row(owe, 'r33')).toBe('0.00');
    expect(row(owe, 'r31')).toBeUndefined();
    const excess = build([out('23', '100.00', '23.00'), inn('23', '400.00', '92.00')]);
    expect(row(excess, 'r33')).toBe('69.00');
    expect(row(excess, 'r32')).toBe('0.00');
    expect(owe.problems).toEqual([]);
  });
});

describe('DPHv25 correction rows', () => {
  it('writes corrections of the base under § 25 to rows 24 and 25 and the corrected deduction under § 53 to row 28, at any rate', () => {
    const vr = build([
      out('23', '1000.00', '230.00'),
      out('23', '-100.00', '-23.00', { kind: 'CREDIT_NOTE', correction: true }),
      out('20', '-50.00', '-10.00', { kind: 'CREDIT_NOTE', correction: true }),
      inn('23', '200.00', '46.00'),
      inn('23', '-40.00', '-9.20', { kind: 'RECEIVED_CREDIT_NOTE', correction: true }),
      entry({ direction: 'IN', treatment: 'EU_GOODS_ACQ', rate: '23', base: '-10.00', vat: '-2.30', deductible: '-2.30', kind: 'RECEIVED_CREDIT_NOTE', correction: true })
    ]);
    expect(vr.problems).toEqual([]);
    expect([row(vr, 'r03'), row(vr, 'r04'), row(vr, 'r07'), row(vr, 'r17')]).toEqual(['1000.00', '230.00', undefined, '230.00']);
    expect([row(vr, 'r24'), row(vr, 'r25'), row(vr, 'r28')]).toEqual(['-160.00', '-35.30', '11.50']);
    expect(row(vr, 'r19')).toBe('46.00');
    expect(row(vr, 'r32')).toBe('160.20');
  });
});

describe('DPHv25 rows of the deduction by its source', () => {
  it('writes the deduction of tax charged by a domestic supplier to rows 20, 20a and 21 and of tax paid on import to rows 22, 22a and 23', () => {
    const vr = build([
      out('23', '2000.00', '460.00'),
      inn('23', '400.00', '92.00'),
      inn('19', '100.00', '19.00'),
      inn('23', '-40.00', '-9.20', { kind: 'RECEIVED_CREDIT_NOTE', correction: true }),
      entry({ direction: 'IN', treatment: 'IMPORT', rate: '23', base: '50.00', vat: '11.50', deductible: '11.50' }),
      entry({ direction: 'IN', treatment: 'EU_GOODS_ACQ', rate: '23', base: '100.00', vat: '23.00', deductible: '23.00' })
    ]);
    expect(vr.problems).toEqual([]);
    expect([row(vr, 'r18'), row(vr, 'r19')]).toEqual(['19.00', '126.50']);
    expect([row(vr, 'r20'), row(vr, 'r20a'), row(vr, 'r21')]).toEqual(['19.00', undefined, '92.00']);
    expect([row(vr, 'r22'), row(vr, 'r22a'), row(vr, 'r23')]).toEqual([undefined, undefined, '11.50']);
  });
});

describe('DPHv25 rates of an earlier tax point', () => {
  it('reports a line taxed at 20% or 10% before 2025 in the rows of the standard and the first reduced rate, not as a rate missing on the form', () => {
    const vr = build([
      out('23', '1000.00', '230.00'),
      out('20', '-200.00', '-40.00', { taxDate: '2024-11-20' }),
      out('10', '100.00', '10.00', { taxDate: '2024-12-05' }),
      inn('20', '300.00', '60.00', { taxDate: '2024-12-10' }),
      inn('10', '50.00', '5.00', { taxDate: '2024-12-10' })
    ]);
    expect(vr.problems).toEqual([]);
    expect([row(vr, 'r01'), row(vr, 'r02'), row(vr, 'r03'), row(vr, 'r04')]).toEqual(['100.00', '10.00', '800.00', '190.00']);
    expect([row(vr, 'r18'), row(vr, 'r19'), row(vr, 'r20'), row(vr, 'r21')]).toEqual(['5.00', '60.00', '5.00', '60.00']);
    expect(row(vr, 'r32')).toBe('135.00');
  });

  it('still rejects a rate that was never valid on the tax point', () => {
    const vr = build([out('20', '100.00', '20.00', { taxDate: '2026-03-10' })]);
    expect(vr.problems.map(p => p.code)).toEqual(['RATE_NOT_ON_FORM']);
  });

  it('flags a domestic supply at a zero rate, which 222/2004 § 27 does not know', () => {
    const vr = build([out('0', '1000.00', '0.00', { treatment: 'ZERO', number: 'F1' })]);
    expect(vr.problems.map(p => [p.code, p.severity])).toEqual([['VAT_ZERO_RATE_DOMESTIC', 'error']]);
    expect(vr.rows.some(r => r.amount === '1000.00')).toBe(false);
  });
});
