// A received invoice that carries the wording of the VAT cash scheme (§ 68d ods. 4) is marked supplierCashBasis on import, from the text, a UBL note, an ISDOC note and a CII note.
import { describe, it, expect } from 'vitest';
import { extractInvoiceFields, recognizeXml, draftFromRecognition } from './index.js';
import { mentionsCashBasis } from './cash-basis.js';

const ubl = (note) => `<?xml version="1.0"?><Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"><cbc:ID>F1</cbc:ID><cbc:IssueDate>2026-03-05</cbc:IssueDate><cbc:InvoiceTypeCode>380</cbc:InvoiceTypeCode>${note ? `<cbc:Note>${note}</cbc:Note>` : ''}<cbc:DocumentCurrencyCode>EUR</cbc:DocumentCurrencyCode><cac:AccountingSupplierParty><cac:Party><cac:PartyName><cbc:Name>Test Dodavatel s.r.o.</cbc:Name></cac:PartyName></cac:Party></cac:AccountingSupplierParty><cac:TaxTotal><cbc:TaxAmount currencyID="EUR">230.00</cbc:TaxAmount></cac:TaxTotal><cac:LegalMonetaryTotal><cbc:TaxExclusiveAmount currencyID="EUR">1000.00</cbc:TaxExclusiveAmount><cbc:PayableAmount currencyID="EUR">1230.00</cbc:PayableAmount></cac:LegalMonetaryTotal></Invoice>`;
const isdoc = (note) => `<?xml version="1.0"?><Invoice xmlns="http://isdoc.cz/namespace/2013" version="6.0.1"><DocumentType>1</DocumentType><ID>F2</ID><IssueDate>2026-03-05</IssueDate>${note ? `<Note>${note}</Note>` : ''}<LocalCurrencyCode>EUR</LocalCurrencyCode><AccountingSupplierParty><Party><PartyName><Name>Test Dodavatel s.r.o.</Name></PartyName></Party></AccountingSupplierParty><LegalMonetaryTotal><TaxExclusiveAmount>1000.00</TaxExclusiveAmount><PayableAmount>1230.00</PayableAmount></LegalMonetaryTotal></Invoice>`;
const cii = (note) => `<?xml version="1.0"?><rsm:CrossIndustryInvoice xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100" xmlns:ram="urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100"><rsm:ExchangedDocument><ram:ID>F3</ram:ID><ram:TypeCode>380</ram:TypeCode>${note ? `<ram:IncludedNote><ram:Content>${note}</ram:Content></ram:IncludedNote>` : ''}</rsm:ExchangedDocument><rsm:SupplyChainTradeTransaction><ram:ApplicableHeaderTradeSettlement><ram:InvoiceCurrencyCode>EUR</ram:InvoiceCurrencyCode></ram:ApplicableHeaderTradeSettlement></rsm:SupplyChainTradeTransaction></rsm:CrossIndustryInvoice>`;

describe('the wording of the VAT cash scheme on a received invoice', () => {
  it('is told in the usual variants and not in a negation or another sentence', () => {
    for (const text of [
      'daň sa uplatňuje na základe prijatia platby',
      'Daň sa uplatňuje na základe prijatia platby.',
      'DAŇ SA UPLATŇUJE NA ZÁKLADE PRIJATIA PLATBY',
      'Uplatňovanie DPH na základe prijatia platby',
      'uplatňovanie dane na základe prijatia platby',
      'Osobitná úprava uplatňovania dane na základe prijatia\nplatby',
      'dan sa uplatnuje na zaklade prijatia platby'
    ]) expect(mentionsCashBasis(text), text).toBe(true);
    for (const text of ['daň sa neuplatňuje na základe prijatia platby', 'Platba bola prijatá na základe faktúry', 'Dodací list, DPH 23%', '']) {
      expect(mentionsCashBasis(text), text).toBe(false);
    }
  });

  it('marks the flag from the text, a UBL note, an ISDOC note and a CII note', () => {
    expect(extractInvoiceFields('Faktúra č. F1\nIČO: 36396567\nDaň sa uplatňuje na základe prijatia platby\nCelkom 1 230,00 EUR').fields.supplierCashBasis).toBe(true);
    expect(extractInvoiceFields('Faktúra č. F1\nCelkom 1 230,00 EUR').fields.supplierCashBasis).toBeUndefined();
    expect(recognizeXml(ubl('Daň sa uplatňuje na základe prijatia platby')).fields.supplierCashBasis).toBe(true);
    expect(recognizeXml(isdoc('Uplatňovanie DPH na základe prijatia platby')).fields.supplierCashBasis).toBe(true);
    expect(recognizeXml(cii('daň sa uplatňuje na základe prijatia platby')).fields.supplierCashBasis).toBe(true);
    for (const xml of [ubl(''), ubl('Ďakujeme za nákup'), isdoc(''), cii('')]) expect(recognizeXml(xml).fields.supplierCashBasis).toBeUndefined();
  });

  it('reaches the draft of a VAT payer and not the draft of a non-payer', () => {
    const recognition = recognizeXml(ubl('Daň sa uplatňuje na základe prijatia platby'));
    const payer = { vatMode: 'PAYER', vatPeriod: 'MONTH', name: 'Test s.r.o.', address: { street: '', city: '', zip: '', country: 'SK' } };
    expect(draftFromRecognition(recognition, { company: payer, today: '2026-03-06' }).supplierCashBasis).toBe(true);
    expect(draftFromRecognition(recognition, { company: { ...payer, vatMode: 'NON_PAYER' }, today: '2026-03-06' }).supplierCashBasis).toBeUndefined();
    expect(draftFromRecognition(recognizeXml(ubl('')), { company: payer, today: '2026-03-06' }).supplierCashBasis).toBeUndefined();
  });
});
