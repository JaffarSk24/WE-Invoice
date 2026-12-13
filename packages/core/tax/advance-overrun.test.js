// An advance tax document deducted on final invoices for more than it holds: the later invoice gets what is left, the checks raise an error,
// and the tax of the splits adds up to the tax of the advance (222/2004 § 19 ods. 4). Invented data.
import { describe, it, expect } from 'vitest';
import { vatRecords } from './records.js';
import { exportChecks } from './checks.js';
import { round, sum } from '../money/index.js';

const company = { id: 'c1', name: 'Sample Trade Ltd', ico: '11111111', legalForm: 'SRO', taxpayerType: 'PO', vatMode: 'PAYER', icDph: 'SK2020000000', vatPeriod: 'MONTH' };
const seller = { name: 'Sample Trade Ltd', icDph: 'SK2020000000', address: { country: 'SK' } };
const buyer = { name: 'Domestic Buyer', icDph: 'SK2020999999', address: { country: 'SK' } };
const gross = (net, vat, over = {}) => ({ net, vat, gross: (Number(net) + Number(vat)).toFixed(2), payable: (Number(net) + Number(vat)).toFixed(2), prepaid: '0.00', ...over });
const sale = (id, date, net, vat, over = {}) => ({
  id, number: id, kind: 'INVOICE', status: 'ISSUED', currency: 'EUR', issueDate: date, taxDate: date, contactId: 'k1', seller, buyer,
  lines: [{ id: 'l1', name: 'Consulting', qty: '1', unitPrice: net, vatRate: '23', vatCategory: 'S' }], totals: gross(net, vat), links: [], ...over
});
const advance = sale('adv', '2026-06-10', '2000.00', '460.00', { kind: 'ADVANCE_TAX_DOC' });
const final = (id, date, link) => sale(id, date, '3000.00', '690.00', {
  totals: gross('3000.00', '690.00', { prepaid: link.amount || '2460.00', payable: (3690 - Number(link.amount || '2460.00')).toFixed(2) }),
  links: [{ kind: 'ADVANCE_DEDUCTION', docId: 'adv', ...link }]
});
const months = ['2026-06', '2026-07', '2026-08', '2026-09'];
const total = (documents) => round(sum(months.map(k => sum(vatRecords(documents, k, company).entries.filter(e => e.direction === 'OUT').map(e => e.vat)))), 2);
const codes = (documents, key) => exportChecks(vatRecords(documents, key, company), documents, company).map(p => `${p.code}:${p.severity}`);

describe('links that take off more than the advance', () => {
  const docs = [advance, final('f1', '2026-07-15', { amount: '1500.00' }), final('f2', '2026-08-15', { amount: '1500.00' })];
  it('give the later invoice only what is left, so the tax is 1380.00', () => {
    expect(total(docs)).toBe('1380.00');
  });
  it('are an error on the invoice that goes over', () => {
    expect(codes(docs, '2026-08')).toContain('ADVANCE_OVER_DEDUCTED:error');
    expect(codes(docs, '2026-07')).not.toContain('ADVANCE_OVER_DEDUCTED:error');
  });
});

describe('two links without an amount', () => {
  const docs = [advance, final('f1', '2026-07-15', {}), final('f2', '2026-08-15', {})];
  it('take the advance off once', () => {
    expect(total(docs)).toBe('1380.00');
    expect(codes(docs, '2026-08')).toContain('ADVANCE_OVER_DEDUCTED:error');
  });
});

describe('a partly deducted advance', () => {
  const docs = [advance, final('f1', '2026-07-15', { amount: '1000.00' })];
  it('is not settled', () => {
    expect(codes(docs, '2026-06')).toContain('ADVANCE_NOT_SETTLED:warning');
  });
});

describe('three links of 820.00 on an advance of 2460.00', () => {
  const docs = [advance, final('f1', '2026-07-15', { amount: '820.00' }), final('f2', '2026-08-15', { amount: '820.00' }), final('f3', '2026-09-15', { amount: '820.00' })];
  it('leave the last split the rest of the tax, so the output tax is 2070.00', () => {
    expect(total(docs)).toBe('2070.00');
  });
});
