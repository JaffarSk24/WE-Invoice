// A VAT payer does not deduct the VAT of a receipt whose seller gives no IČ
// DPH (222/2004 § 49 ods. 1, § 74 ods. 3): the VAT records, the reports and
// the cash journal agree. Invented companies and amounts only.
import { describe, it, expect } from 'vitest';
import { vatRecords } from './records.js';
import { buildVatReturn } from './vat-return.js';
import { buildKv } from './kv.js';
import { exportChecks } from './checks.js';
import { withCarUse } from './car-use.js';
import { entriesForPayment } from '../ledger/payment-entries.js';

const company = { id: 'c', name: 'Firma Skúška', vatMode: 'PAYER', vatPeriod: 'MONTH', icDph: 'SK2020123457', address: { country: 'SK' }, closedPeriods: [] };
const receipt = (id, seller, over = {}) => ({
  id, kind: 'EXPENSE_RECEIPT', status: 'PROCESSED', number: `B-${id}`, issueDate: '2026-03-10', taxDate: '2026-03-10', receivedDate: '2026-03-10', currency: 'EUR',
  seller: { name: 'Predajňa Test', ico: '35000001', ...seller, address: { country: 'SK' } }, buyer: { name: 'Firma Skúška', icDph: 'SK2020123457', address: { country: 'SK' } },
  lines: [{ id: `${id}-l`, kind: 'ITEM', name: 'Tovar', qty: '1', unitPrice: '100.00', vatRate: '23', vatCategory: 'S' }],
  totals: { net: '100.00', vat: '23.00', gross: '123.00' }, payments: [], links: [],
  inbox: { receiptId: `O-${id.toUpperCase()}0000000000000000`, okp: null, sources: { supplierName: 'ekasa', ico: 'ekasa', total: 'ekasa' } }, ...over
});
const withoutId = receipt('r1', { icDph: null });
const withId = receipt('r2', { icDph: 'SK2020999991' });

describe('a receipt of a seller without IČ DPH', () => {
  it('keeps its VAT in the records but deducts none of it', () => {
    const [entry] = vatRecords([withoutId], '2026-03', company).entries;
    expect(entry).toMatchObject({ docId: 'r1', vat: '23.00', deductible: '0.00' });
    const [other] = vatRecords([withId], '2026-03', company).entries;
    expect(other).toMatchObject({ docId: 'r2', deductible: '23.00' });
  });

  it('adds nothing to the deduction of the return, while the same receipt with IČ DPH does', () => {
    const none = buildVatReturn(vatRecords([withoutId], '2026-03', company), { company });
    const some = buildVatReturn(vatRecords([withId], '2026-03', company), { company });
    const deducted = (vr) => Object.entries(vr.amounts).filter(([k]) => k.startsWith('deduction.')).reduce((s, [, v]) => s + Number(v || 0), 0);
    expect(deducted(none)).toBe(0);
    expect(deducted(some)).toBe(23);
  });

  it('is not in the control statement', () => {
    const kv = (docs) => JSON.stringify(buildKv(vatRecords(docs, '2026-03', company), { company }).sections);
    expect(kv([withoutId])).toBe(kv([]));
    expect(kv([withId])).not.toBe(kv([]));
  });

  it('is an expense with its tax in the cash journal, in parts too', () => {
    const paid = (amount) => ({ id: 'p1', date: '2026-03-10', amount, method: 'CASH' });
    expect(entriesForPayment(withoutId, paid('123.00'), company)).toMatchObject([{ amount: '123.00', vat: '0.00' }]);
    expect(entriesForPayment(withoutId, paid('61.50'), company)).toMatchObject([{ amount: '61.50', vat: '0.00' }]);
    expect(entriesForPayment(withId, paid('123.00'), company)).toMatchObject([{ amount: '123.00', vat: '23.00' }]);
  });

  it('has the same tax in the journal as in the return for a seller of any country', () => {
    const paid = { id: 'p1', date: '2026-03-10', amount: '123.00', method: 'CASH' };
    const cases = [['SK', 'SK2020999991', '23.00'], ['AT', 'ATU12345678', '0.00'], ['CH', null, '23.00']];
    for (const [country, icDph, vat] of cases) {
      const doc = { ...withId, kind: 'RECEIVED_INVOICE', status: 'TO_PROCESS', inbox: null, seller: { name: 'Hotel', icDph, address: { country } } };
      expect(entriesForPayment(doc, paid, company)).toMatchObject([{ amount: '123.00', vat }]);
      expect(vatRecords([doc], '2026-03', company).entries.map(x => x.deductible)).toEqual([vat]);
      const car = { ...doc, lines: doc.lines.map(l => ({ ...l, name: 'Natural 95' })) };
      const half = withCarUse(car, { ...company, carUse: { kind: 'SHARED', costShare: '100' } });
      const booked = entriesForPayment(half, paid, company).reduce((t, x) => t + Number(x.vat || 0), 0);
      const deducted = vatRecords([half], '2026-03', company).entries.reduce((t, x) => t + Number(x.deductible), 0);
      expect(booked).toBe(deducted);
      expect(deducted).toBe(Number(vat) / 2);
    }
  });

  it('deducts nothing for a non-payer either way', () => {
    const non = { ...company, vatMode: 'NON_PAYER', icDph: null };
    expect(vatRecords([withId], '2026-03', non).entries.every(e => e.deductible === '0.00')).toBe(true);
  });

  it('with fuel waits without the warning of a full deduction, which it does not have', () => {
    const codes = (seller) => {
      const fuel = receipt('f1', seller, { status: 'TO_PROCESS', lines: [{ id: 'f', kind: 'ITEM', name: 'Natural 95', qty: '1', unitPrice: '100.00', vatRate: '23', vatCategory: 'S' }] });
      return exportChecks(vatRecords([fuel], '2026-03', company), [fuel], company).map(p => p.code);
    };
    expect(codes({ icDph: null })).not.toContain('CAR_USE_NOT_TOLD');
    expect(codes({ icDph: 'SK2020999991' })).toContain('CAR_USE_NOT_TOLD');
  });
});

describe('a receipt whose seller did not come from eKasa', () => {
  const byHand = receipt('h1', { icDph: null }, { inbox: undefined });
  const byOcr = receipt('o1', { icDph: null }, { inbox: { receiptId: null, okp: null, sources: { supplierName: 'ocr', ico: 'ocr', total: 'ocr' } } });
  const offlineText = receipt('t1', { icDph: null }, { inbox: { receiptId: null, okp: 'abcd1234', sources: { supplierName: 'text', ico: 'text' } } });

  it('keeps the deduction of an older receipt entered by hand, read by OCR or known only by its OKP', () => {
    for (const d of [byHand, byOcr, offlineText]) {
      const [entry] = vatRecords([d], '2026-03', company).entries;
      expect(entry).toMatchObject({ docId: d.id, vat: '23.00', deductible: '23.00' });
    }
  });

  it('leaves the return of a past period as it was', () => {
    const older = { ...byHand, id: 'h2', number: 'B-h2', issueDate: '2025-11-04', taxDate: '2025-11-04', receivedDate: '2025-11-04' };
    const invoice = { ...older, id: 'i2', kind: 'RECEIVED_INVOICE', number: 'F-i2', seller: { ...older.seller, icDph: 'SK2020999991' } };
    const deducted = (docs) => {
      const vr = buildVatReturn(vatRecords(docs, '2025-11', company), { company });
      return Object.entries(vr.amounts).filter(([k]) => k.startsWith('deduction.')).reduce((s, [, v]) => s + Number(v || 0), 0);
    };
    expect(deducted([older])).toBe(deducted([invoice]));
    expect(deducted([older])).toBe(23);
  });
});
