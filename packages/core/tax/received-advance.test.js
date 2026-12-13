// A received advance tax document is deducted in the month it is held and paid for, and the final invoice deducts only the rest (222/2004 § 19 ods. 4, § 49 ods. 1, § 51 ods. 1). Invented data.
import { describe, it, expect } from 'vitest';
import { vatRecords } from './records.js';
import { buildVatReturn } from './vat-return.js';
import { buildKv } from './kv.js';
// Invented records of a VAT payer, written out in full (no shared sample module).
const S = {
  company: (over = {}) => ({ id: 'c1', name: 'Sample Trade Ltd', ico: '11111111', legalForm: 'SRO', taxpayerType: 'PO', vatMode: 'NONPAYER', ...over }),
  line: (over = {}) => ({ id: 'l1', name: 'Consulting', qty: '1', unitPrice: '100.00', vatCategory: 'O', ...over }),
  totals: (gross, over = {}) => ({ net: gross, vat: '0.00', gross, payable: gross, prepaid: '0.00', ...over }),
  received: (over = {}) => ({ id: 'r1', kind: 'RECEIVED_INVOICE', status: 'TO_PROCESS', currency: 'EUR', issueDate: '2026-06-01', taxDate: '2026-06-01', links: [], ...over })
};

const company = S.company({ vatMode: 'PAYER', icDph: 'SK2020000000', vatPeriod: 'MONTH' });
const seller = { name: 'Builder', icDph: 'SK2020999999', address: { country: 'SK' } };
const buyer = { name: 'Me', icDph: 'SK2020000000', address: { country: 'SK' } };
const line = (net) => S.line({ unitPrice: net, vatRate: '23', vatCategory: 'S' });
const doc = (id, kind, date, net, vat, over = {}) => S.received({ id, number: id, kind, issueDate: date, taxDate: date, receivedDate: date, seller, buyer, lines: [line(net)], totals: S.totals((Number(net) + Number(vat)).toFixed(2), { net, vat }), ...over });
const advance = (over = {}) => doc('adv', 'RECEIVED_ADVANCE_TAX_DOC', '2026-06-10', '1000.00', '230.00', { receivedDate: '2026-06-12', ...over });
const full = (over = {}) => doc('fin', 'RECEIVED_INVOICE', '2026-07-15', '3000.00', '690.00', { totals: S.totals('3690.00', { net: '3000.00', vat: '690.00', prepaid: '1230.00', payable: '2460.00' }), links: [{ kind: 'ADVANCE_DEDUCTION', docId: 'adv' }], ...over });
const deducted = (docs, key) => vatRecords(docs, key, company).entries.map(e => [e.docId, e.base, e.vat, e.deductible]);

describe('a received advance tax document', () => {
  it('is deducted in the month of the payment and the final invoice deducts only the rest', () => {
    const docs = [advance(), full()];
    expect(deducted(docs, '2026-06')).toEqual([['adv', '1000.00', '230.00', '230.00']]);
    expect(deducted(docs, '2026-07')).toEqual([['fin', '2000.00', '460.00', '460.00']]);
    for (const [key, vat, base] of [['2026-06', '230.00', '1000.00'], ['2026-07', '460.00', '2000.00']]) {
      const records = vatRecords(docs, key, company);
      expect(buildVatReturn(records, { company }).amounts).toMatchObject({ 'deduction.STANDARD': vat });
      const b2 = buildKv(records, { company }).sections.B2;
      expect(b2.map(r => [r.base, r.vat])).toEqual([[base, vat]]);
    }
  });
  it('waits for the month it is received when that is after the payment', () => {
    const docs = [advance({ receivedDate: '2026-07-03' }), full()];
    expect(deducted(docs, '2026-06')).toEqual([]);
    expect(deducted(docs, '2026-07').map(e => e[0])).toEqual(['adv', 'fin']);
  });
  it('is not taken off a final invoice that already carries the advance as negative lines', () => {
    const net = doc('fin', 'RECEIVED_INVOICE', '2026-07-15', '2000.00', '460.00', { lines: [line('3000.00'), line('-1000.00')], totals: S.totals('2460.00', { net: '2000.00', vat: '460.00', payable: '2460.00' }), links: [{ kind: 'ADVANCE_DEDUCTION', docId: 'adv' }] });
    expect(deducted([advance(), net], '2026-07')).toEqual([['fin', '2000.00', '460.00', '460.00']]);
  });
  it('flags a final invoice that fits neither layout and takes nothing off', () => {
    const odd = full({ totals: S.totals('3690.00', { net: '3000.00', vat: '690.00', prepaid: '1230.00', payable: '2000.00' }) });
    const r = vatRecords([advance(), odd], '2026-07', company);
    expect(r.problems.map(p => p.code)).toContain('RECEIVED_ADVANCE_SHAPE_UNKNOWN');
    expect(r.entries.map(e => e.vat)).toEqual(['690.00']);
  });
  it('leaves nothing to deduct on a final invoice the advance covers whole', () => {
    const whole = doc('fin', 'RECEIVED_INVOICE', '2026-07-15', '1000.00', '230.00', { totals: S.totals('1230.00', { net: '1000.00', vat: '230.00', prepaid: '1230.00', payable: '0.00' }), links: [{ kind: 'ADVANCE_DEDUCTION', docId: 'adv' }] });
    expect(deducted([advance(), whole], '2026-07')).toEqual([]);
  });
});
