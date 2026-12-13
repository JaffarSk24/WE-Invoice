// A document without a number of its own: the variable symbol, the receipt id or the ISDOC UUID stand in, else the user is asked.
import { describe, it, expect } from 'vitest';
import { extractInvoiceFields, recognizeXml, draftFromRecognition } from '../../index.js';

const company = { name: 'Zlatý Orol s. r. o.', ico: '36123455', dic: '2020123402', icDph: null, vatMode: 'NON_PAYER', bankAccounts: [] };
const ctx = { company, today: '2026-10-18' };

describe('number of a document that prints none', () => {
  it('takes the variable symbol, unsure', () => {
    const r = extractInvoiceFields('Dodávateľ: Tlačiareň Orava s.r.o.\nIČO: 45551235\nVariabilný symbol: 20260177\nDátum vystavenia: 03.10.2026\nSpolu na úhradu: 40,00 EUR', ctx);
    expect(r.fields.number).toBe('20260177');
    expect(r.fieldConfidence.number).toBeLessThan(0.7);
  });

  it('takes the receipt id of a register receipt', () => {
    const r = extractInvoiceFields('Prenosná pokladnica\nKód pokladnice: 99921225662920001\n01.12.2026 13:46:20\nID dokladu: V-A7632EAA00424615A32EAA00426615EE\nOKP: f75fe9df-c9c51540-b3570be6-c1e58627-55dbe8ce\nSPOLU: 12,00 €', ctx);
    expect(r.fields.number).toBe('V-A7632EAA00424615A32EAA00426615EE');
  });

  it('reads the number of a cash withdrawal slip', () => {
    expect(extractInvoiceFields('VÝBER č. 0004\nPrenosná pokladnica\n01.12.2026 13:46:20\nSPOLU: -1 350,00 €', ctx).fields.number).toBe('0004');
  });

  it('falls back to the UUID of an ISDOC invoice without ID', () => {
    const xml = '<?xml version="1.0"?><Invoice xmlns="http://isdoc.cz/namespace/2013" version="6.0.2"><DocumentType>1</DocumentType><UUID>0b1f6c2e-0000-4000-8000-000000000001</UUID><IssueDate>2026-10-03</IssueDate><LocalCurrencyCode>EUR</LocalCurrencyCode><LegalMonetaryTotal><TaxExclusiveAmount>1.00</TaxExclusiveAmount><TaxInclusiveAmount>1.00</TaxInclusiveAmount><PayableAmount>1.00</PayableAmount></LegalMonetaryTotal></Invoice>';
    expect(recognizeXml(xml, ctx).fields.number).toBe('0b1f6c2e-0000-4000-8000-000000000001');
  });

  it('marks a number nothing could read for the review, so the user types it', () => {
    const r = extractInvoiceFields('Dodávateľ: Tlačiareň Orava s.r.o.\nDátum vystavenia: 03.10.2026\nSpolu na úhradu: 40,00 EUR', ctx);
    expect(r.fields.number).toBeUndefined();
    const doc = draftFromRecognition(r, ctx);
    expect(doc.number).toBeNull();
    expect(doc.inbox.fieldConfidence.number).toBe(0);
  });
});
