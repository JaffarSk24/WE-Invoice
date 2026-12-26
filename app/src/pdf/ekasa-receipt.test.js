// The PDF kept with a receipt read by the camera: what eKasa holds of an
// invented receipt, printed in Slovak in the local time, with nothing
// worked out and nothing empty.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { receiptDefinition, receiptFileName, buildReceiptPdf } from './ekasa-receipt.js';
import { nodePdfEngine, pdfBytes, pageCount } from '../../../tests/helpers/pdf-node-engine.js';

const RECEIPT = JSON.parse(readFileSync(new URL('../../../tests/fixtures/inbox/qr/ekasa-receipt.json', import.meta.url), 'utf8'));
const now = new Date('2026-12-31T23:30:00Z');

// Every text of a definition in reading order, a cell or a run on its own.
function texts(node) {
  if (node === null || node === undefined) return [];
  if (typeof node === 'string') return [node];
  if (Array.isArray(node)) return node.flatMap(texts);
  return [node.text, node.stack, node.columns, node.table?.body].flatMap(texts);
}

describe('the PDF of an eKasa receipt', () => {
  it('prints the seller, the items, the sums and the identity of the receipt', () => {
    const def = receiptDefinition(RECEIPT, { now });
    const all = texts(def.content);
    expect(all).toEqual(expect.arrayContaining(['Pokladničný doklad', 'Údaje zo systému eKasa', RECEIPT.seller.name, RECEIPT.seller.address]));
    expect(all).toContain('IČO: 36987123   DIČ: 2055667702   IČ DPH: SK2055667702');
    expect(all.join('|')).toContain('Natural 95|42,15|23 %|69,93|Umývanie Štandard|1|23 %|9,90|Káva|1|5 %|2,10');
    expect(all.join('|')).toContain('Spolu|81,93 EUR|DPH, základná sadzba|14,93 EUR|DPH, druhá znížená sadzba|0,10 EUR');
    // 15:42 UTC is 17:42 in Bratislava in October.
    expect(all).toEqual(expect.arrayContaining(['14.10.2026 17:42:05', RECEIPT.receiptId, RECEIPT.okp]));
    expect(def.content.at(-1).columns[1].qr).toBe(RECEIPT.receiptId);
    expect(def.info).toEqual({ title: `Pokladničný doklad ${RECEIPT.receiptId}`, author: RECEIPT.seller.name, creator: 'WE Invoice', producer: 'WE Invoice' });
    // Made after midnight here, when the UTC day is still the last of the year.
    expect(texts(def.footer(1, 2)).join('|')).toBe('Zostavené 01.01.2027 z údajov systému eKasa. Nie je to kópia papierového dokladu.|1 / 2');
  });

  it('leaves out what eKasa does not give', () => {
    const all = texts(receiptDefinition({ receiptId: 'V-1', okp: null, issuedAt: null, seller: { name: '', ico: '', dic: '', icDph: null, address: '' }, items: [], totals: { total: '-3.50', vat: { basic: '0.00' } } }, { now }).content).join('|');
    expect(all).toContain('Spolu|-3,50 EUR');
    expect(all).not.toMatch(/undefined|null|IČO|OKP|Dátum|Položka|DPH/);
    expect(receiptDefinition({ receiptId: 'V-1' }, { now }).content).toBeTruthy();
  });

  it('does not print a default of the gateway as a fact', () => {
    const all = texts(receiptDefinition({ ...RECEIPT, issuedAt: '2026-10-13T22:00:00.000Z', totals: { total: '0' } }, { now }).content);
    expect(all).toEqual(expect.arrayContaining(['14.10.2026', 'neuvedené']));
    expect(all).not.toContain('0,00 EUR');
  });

  it('names the file by the day, the seller and the end of the receipt id', () => {
    expect(receiptFileName(RECEIPT)).toBe('Blocek_14.10.2026_Cerpacia_stanica_Slnovrat_s.r.o_6D1A.pdf'.replace('6D1A', RECEIPT.receiptId.slice(-6)));
    expect(receiptFileName({ receiptId: 'V-123456789' })).toBe('Blocek_456789.pdf');
  });

  it('is a real PDF, a long receipt over several pages', async () => {
    const one = await pdfBytes(await buildReceiptPdf(RECEIPT, { now, engine: nodePdfEngine }));
    expect(pageCount(one)).toBe(1);
    const items = Array.from({ length: 70 }, (_, i) => ({ name: `Tovar ${i + 1}`, qty: '1', price: '1.00', vatRate: '19' }));
    expect(pageCount(await pdfBytes(await buildReceiptPdf({ ...RECEIPT, items }, { now, engine: nodePdfEngine })))).toBeGreaterThan(1);
  });
});
