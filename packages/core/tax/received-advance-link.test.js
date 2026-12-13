// A received final invoice deducts only the rest of the tax once it is linked to the advance tax document, and is warned about before (222/2004 § 49 ods. 1, § 51 ods. 1 písm. a)). Invented data.
import { describe, it, expect } from 'vitest';
import { vatRecords } from './records.js';
import { buildVatReturn } from './vat-return.js';
import { buildKv } from './kv.js';
import { exportChecks } from './checks.js';
import { advanceDocsFor, deductedAdvanceDocsOf, withAdvanceDeduction, withoutAdvanceDeduction, unlinkedAdvanceDocs } from './received-advance-links.js';
// Invented records of a VAT payer, written out in full (no shared sample module).
const S = {
  company: (over = {}) => ({ id: 'c1', name: 'Sample Trade Ltd', ico: '11111111', legalForm: 'SRO', taxpayerType: 'PO', vatMode: 'NONPAYER', ...over }),
  line: (over = {}) => ({ id: 'l1', name: 'Consulting', qty: '1', unitPrice: '100.00', vatCategory: 'O', ...over }),
  totals: (gross, over = {}) => ({ net: gross, vat: '0.00', gross, payable: gross, prepaid: '0.00', ...over }),
  received: (over = {}) => ({ id: 'r1', kind: 'RECEIVED_INVOICE', status: 'TO_PROCESS', currency: 'EUR', issueDate: '2026-06-01', taxDate: '2026-06-01', links: [], ...over })
};

const company = S.company({ vatMode: 'PAYER', icDph: 'SK2020000000', vatPeriod: 'MONTH' });
const seller = { name: 'Builder', ico: '36000001', icDph: 'SK2020999999', address: { country: 'SK' } };
const buyer = { name: 'Me', icDph: 'SK2020000000', address: { country: 'SK' } };
const line = (net) => S.line({ unitPrice: net, vatRate: '23', vatCategory: 'S' });
const doc = (id, kind, date, net, vat, over = {}) => S.received({ id, number: id, kind, issueDate: date, taxDate: date, receivedDate: date, seller, buyer, lines: [line(net)], totals: S.totals((Number(net) + Number(vat)).toFixed(2), { net, vat }), ...over });
const advance = (over = {}) => doc('adv', 'RECEIVED_ADVANCE_TAX_DOC', '2026-06-10', '1000.00', '230.00', { receivedDate: '2026-06-12', ...over });
const full = (over = {}) => doc('fin', 'RECEIVED_INVOICE', '2026-07-15', '3000.00', '690.00', { totals: S.totals('3690.00', { net: '3000.00', vat: '690.00', prepaid: '1230.00', payable: '2460.00' }), ...over });
const month = (docs, key) => buildVatReturn(vatRecords(docs, key, company), { company }).amounts['deduction.STANDARD'];
const vatOf = (docs) => month(docs, '2026-07');
const both = (docs) => (Number(month(docs, '2026-06')) + Number(vatOf(docs))).toFixed(2);
const codes = (docs) => exportChecks(vatRecords(docs, '2026-07', company), docs, company).map(p => p.code);

describe('the link of a received final invoice to its advance tax document', () => {
  it('deducts the whole tax again without the link, and warns naming both documents', () => {
    const docs = [advance(), full()];
    expect(both(docs)).toBe('920.00');
    const warning = exportChecks(vatRecords(docs, '2026-07', company), docs, company).find(p => p.code === 'ADVANCE_DOC_NOT_LINKED');
    expect(warning).toMatchObject({ severity: 'warning', docId: 'fin', number: 'fin', params: { advance: 'adv' } });
  });
  it('deducts 690 once the invoice is linked, and the warning is gone', () => {
    const linked = withAdvanceDeduction(full(), advance());
    expect(linked.links).toEqual([{ kind: 'ADVANCE_DEDUCTION', docId: 'adv' }]);
    const docs = [advance(), linked];
    expect(vatOf(docs)).toBe('460.00');
    expect(both(docs)).toBe('690.00');
    const records = vatRecords(docs, '2026-07', company);
    expect(buildKv(records, { company }).sections.B2.map(r => [r.base, r.vat])).toEqual([['2000.00', '460.00']]);
    expect(codes(docs)).not.toContain('ADVANCE_DOC_NOT_LINKED');
  });
  it('writes and removes the link without touching other links', () => {
    const other = { kind: 'ADVANCE_PAID', docId: 'zf', amount: '10.00' };
    const linked = withAdvanceDeduction(full({ links: [other] }), advance());
    expect(withAdvanceDeduction(linked, advance()).links).toHaveLength(2);
    expect(withoutAdvanceDeduction(linked, 'adv').links).toEqual([other]);
  });
  it('offers the open advance documents of the same supplier that no final invoice deducts', () => {
    const elsewhere = advance({ id: 'adv2', seller: { name: 'Other', ico: '36000009', icDph: 'SK2020888888' } });
    const taken = advance({ id: 'adv3', number: 'adv3' });
    const other = full({ id: 'fin2', links: [{ kind: 'ADVANCE_DEDUCTION', docId: 'adv3' }] });
    const docs = [advance(), elsewhere, taken, other, full()];
    expect(advanceDocsFor(full(), docs).map(d => d.id)).toEqual(['adv']);
    expect(unlinkedAdvanceDocs(docs).map(x => [x.invoice.id, x.advances.map(a => a.id)])).toEqual([['fin', ['adv']]]);
  });
  it('does not warn about a final invoice that shows the advance as a negative line', () => {
    const net = doc('fin', 'RECEIVED_INVOICE', '2026-07-15', '2000.00', '460.00', { lines: [line('3000.00'), line('-1000.00')] });
    expect(codes([advance(), net])).not.toContain('ADVANCE_DOC_NOT_LINKED');
  });
  // An imported invoice has payable = gross and prepaid 0.00: linking must still take the advance off, and a shape that fits nothing is raised.
  const intake = (over = {}) => full({ totals: S.totals('3690.00', { net: '3000.00', vat: '690.00', payable: '3690.00' }), ...over });
  const problems = (docs, key = '2026-07') => exportChecks(vatRecords(docs, key, company), docs, company).map(p => p.code);
  it('does not take the advance off an imported invoice without a negative line, and raises it', () => {
    const docs = [advance(), withAdvanceDeduction(intake(), advance())];
    expect(problems(docs)).toContain('RECEIVED_ADVANCE_SHAPE_UNKNOWN');
  });
  it('does not warn a non-payer about the tax it would deduct again', () => {
    const non = S.company({ vatMode: 'NON_PAYER' });
    const docs = [advance(), full()];
    expect(exportChecks(vatRecords(docs, '2026-07', non), docs, non).map(p => p.code)).not.toContain('ADVANCE_DOC_NOT_LINKED');
  });
  it('raises a broken link and lists no link to a cancelled advance document', () => {
    const docs = [advance({ status: 'CANCELLED' }), withAdvanceDeduction(full(), advance())];
    expect(problems(docs)).toContain('ADVANCE_LINK_BROKEN');
    expect(deductedAdvanceDocsOf(docs[1], docs)[0].advance).toBeNull();
    expect(vatOf(docs)).toBe('690.00');
  });
  it('warns only the first final invoice of the supplier, and not a smaller unrelated one', () => {
    const service = doc('svc', 'RECEIVED_INVOICE', '2026-06-20', '100.00', '23.00');
    expect(unlinkedAdvanceDocs([advance(), service])).toEqual([]);
    const docs = [advance(), full({ id: 'fin', number: 'fin' }), full({ id: 'f2', number: 'f2', issueDate: '2026-07-20' })];
    expect(unlinkedAdvanceDocs(docs).map(x => x.invoice.id)).toEqual(['fin']);
  });
});
