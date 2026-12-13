// Control statement: an invoice to a buyer who is a taxable person without a VAT id but with an IČO belongs in A.1 and its correction
// in C.1 with the Odb column empty (222/2004 § 78a ods. 2 písm. a); the schema makes Odb optional there), a buyer with a foreign
// VAT id is listed in A.1 with it, and a consumer without an IČO stays in D.2. Invented data.
import { describe, it, expect } from 'vitest';
import { vatRecords } from './records.js';
import { buildKv } from './kv.js';

const company = { id: 'c', name: 'Firma', vatMode: 'PAYER', vatPeriod: 'MONTH', icDph: 'SK2020123457', address: { country: 'SK', street: 'Hlavna 1', city: 'Bratislava', zip: '81101' }, closedPeriods: [] };
const me = { name: 'Firma', icDph: 'SK2020123457', ico: '12345678', address: { country: 'SK' } };
const buyer = (over = {}) => ({ name: 'Remeslo', ico: '36000001', address: { country: 'SK' }, ...over });
let n = 0;
const doc = (over = {}) => {
  n += 1;
  return {
    id: `d${n}`, kind: 'INVOICE', status: 'ISSUED', number: `F${n}`, issueDate: '2026-03-10', taxDate: '2026-03-10', currency: 'EUR',
    seller: me, buyer: buyer(), payments: [], links: [], updatedAt: '2026-03-10T08:00:00.000Z',
    lines: [{ id: 'l', name: 'X', qty: '1', unitPrice: '100.00', vatRate: '23', vatCategory: 'S' }], ...over
  };
};
const kvOf = (documents) => buildKv(vatRecords(documents, '2026-03', company), { company });
const credit = () => doc({ kind: 'CREDIT_NOTE', number: 'D100', links: [{ kind: 'CORRECTS', docId: 'orig' }], lines: [{ id: 'l', name: 'X', qty: '1', unitPrice: '-40.00', vatRate: '23', vatCategory: 'S' }] });

describe('buyers without a VAT id in the control statement', () => {
  it('lists an invoice to a buyer with an IČO and no VAT id in A.1 without the Odb column', () => {
    const kv = kvOf([doc({ number: 'F100' })]);
    expect(kv.sections.A1.map(r => [r.number, r.buyer, r.base, r.vat])).toEqual([['F100', '', '100.00', '23.00']]);
    expect(kv.sections.D2).toEqual([]);
    expect(kv.xml).toMatch(/<A1 F="F100" Den="2026-03-10" Z="100.00" D="23.00" S="23"\/>/);
  });

  it('lists the correction of such an invoice in C.1 without the Odb column', () => {
    const kv = kvOf([doc({ id: 'orig', number: 'F100' }), credit()]);
    expect(kv.sections.C1.map(r => [r.number, r.original, r.buyer, r.base])).toEqual([['D100', 'F100', '', '-40.00']]);
    expect(kv.sections.D2).toEqual([]);
    expect(kv.xml).toMatch(/<C1 FO="D100" FP="F100" ZR="-40.00" DR="-9.20" S="23"\/>/);
  });

  it('keeps a consumer without an IČO and a VAT id in D.2', () => {
    const kv = kvOf([doc({ buyer: buyer({ name: 'Jana', ico: '' }) })]);
    expect(kv.sections.A1).toEqual([]);
    expect(kv.sections.D2).toHaveLength(1);
  });

  it('lists a domestic sale to a buyer with a foreign VAT id in A.1 with it as Odb', () => {
    const kv = kvOf([doc({ buyer: buyer({ icDph: 'CZ27000001', address: { country: 'CZ' } }) })]);
    expect(kv.sections.D2).toEqual([]);
    expect(kv.xml).toMatch(/<A1 Odb="CZ27000001" /);
  });

  it('keeps a buyer with a Slovak VAT id in A.1 with the Odb column', () => {
    const kv = kvOf([doc({ buyer: buyer({ icDph: 'SK2021234567' }) })]);
    expect(kv.xml).toMatch(/<A1 Odb="SK2021234567" /);
  });
});
