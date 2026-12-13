// The buyer block of an issued invoice, read the way the supplier block of a received one is.
import { describe, it, expect } from 'vitest';
import { extractInvoiceFields, recognizeXml, buyerSnapshot } from '../../index.js';

const company = { name: 'Zlatý Orol s. r. o.', ico: '36123455', dic: '2020123402', icDph: null, bankAccounts: [] };
const ctx = { company, today: '2026-10-18' };
const buyer = (text, c = ctx) => Object.fromEntries(Object.entries(extractInvoiceFields(text, c).fields).filter(([k]) => k.startsWith('buyer')));

const STACKED = `Dodávateľ  Faktúra  20260002
Zlatý Orol s. r. o.
Hlavná 1
900 31 Stupava
Slovensko
IČO: 36123455  DIČ: 2020123402
Odberateľ
Vzorová dielňa, s.r.o.
Lipová 12
010 01 Žilina
Kontaktné údaje  Slovensko
E-mail:  info@example.test  IČO: 45551235  DIČ: 2021111114
Mestský súd Bratislava III, oddiel Sro, vložka 1/B
Dátum vystavenia: 03.01.2026  Dátum splatnosti: 10.01.2026
Spolu na úhradu:  779,93 EUR`;

describe('buyer of an issued invoice from its text', () => {
  it('reads name, address and identifiers of a block under the label, skipping the own company', () => {
    expect(buyer(STACKED)).toEqual({
      buyerName: 'Vzorová dielňa, s.r.o.',
      buyerAddress: { street: 'Lipová 12', city: 'Žilina', zip: '010 01', country: 'SK' },
      buyerIco: '45551235', buyerDic: '2021111114'
    });
  });

  it('reads the zip after the town and a name printed after the label on its line', () => {
    const f = buyer(`Odberateľ: Wolt Dielo s.r.o.
Mlynské Nivy 5
Bratislava, 81109
Slovensko
IČO: 45551235
IČ DPH: SK2021111114
Platobné obdobie: 16.02.2026 - 28.02.2026`);
    expect(f).toMatchObject({ buyerName: 'Wolt Dielo s.r.o.', buyerIco: '45551235', buyerIcDph: 'SK2021111114', buyerDic: '2021111114' });
    expect(f.buyerAddress).toEqual({ street: 'Mlynské Nivy 5', city: 'Bratislava', zip: '811 09', country: 'SK' });
  });

  it('cuts the buyer column when the supplier stands beside it', () => {
    const f = buyer(`Dodávateľ:  Odberateľ:
Zlatý Orol s. r. o.  Vzorová dielňa, s.r.o.
Hlavná 1  Lipová 12
900 31 Stupava  010 01 Žilina
IČO: 36123455  IČO: 45551235
Dátum vystavenia: 03.01.2026`);
    expect(f).toMatchObject({ buyerName: 'Vzorová dielňa, s.r.o.', buyerIco: '45551235' });
    expect(f.buyerAddress).toMatchObject({ street: 'Lipová 12', city: 'Žilina' });
  });

  it('finds no buyer on a received invoice, where the buyer is the own company, and none on a text without a label', () => {
    expect(buyer(`Dodávateľ: Tlačiareň Orava s.r.o.\nIČO: 45551235\nOdberateľ: Zlatý Orol s. r. o.\nIČO: 36123455\nDátum vystavenia: 03.01.2026`)).toEqual({});
    expect(buyer('Faktúra 2026001\nSpolu na úhradu: 10,00 EUR')).toEqual({});
  });
});

const isdoc = (customer) => `<?xml version="1.0" encoding="utf-8"?>
<Invoice xmlns="http://isdoc.cz/namespace/2013" version="6.0.2"><DocumentType>1</DocumentType><ID>20260002</ID><IssueDate>2026-01-03</IssueDate>
<LocalCurrencyCode>EUR</LocalCurrencyCode>
<AccountingSupplierParty><Party><PartyIdentification><ID>36123455</ID></PartyIdentification><PartyName><Name>Zlatý Orol s. r. o.</Name></PartyName></Party></AccountingSupplierParty>
${customer}
<LegalMonetaryTotal><TaxExclusiveAmount>100.00</TaxExclusiveAmount><TaxInclusiveAmount>100.00</TaxInclusiveAmount><PayableAmount>100.00</PayableAmount></LegalMonetaryTotal></Invoice>`;

describe('buyer of an issued invoice from its e-invoice XML', () => {
  it('reads the customer party of an ISDOC invoice', () => {
    const r = recognizeXml(isdoc(`<AccountingCustomerParty><Party><PartyIdentification><ID>45551235</ID></PartyIdentification><PartyName><Name>Vzorová dielňa, s.r.o.</Name></PartyName>
<PostalAddress><StreetName>Lipová</StreetName><BuildingNumber>12</BuildingNumber><CityName>Žilina</CityName><PostalZone>01001</PostalZone><Country><IdentificationCode>SK</IdentificationCode></Country></PostalAddress>
<PartyTaxScheme><CompanyID>2021111114</CompanyID><TaxScheme>TIN</TaxScheme></PartyTaxScheme></Party></AccountingCustomerParty>`), ctx);
    expect(r.fields).toMatchObject({ buyerName: 'Vzorová dielňa, s.r.o.', buyerIco: '45551235', buyerDic: '2021111114' });
    expect(r.fields.buyerAddress).toEqual({ street: 'Lipová 12', city: 'Žilina', zip: '01001', country: 'SK' });
  });

  it('has no buyer fields when the invoice names no customer', () => {
    expect(recognizeXml(isdoc(''), ctx).fields.buyerName).toBeUndefined();
  });
});

const cii = (buyer) => `<?xml version="1.0"?><rsm:CrossIndustryInvoice xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100" xmlns:ram="urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100"><rsm:ExchangedDocument><ram:ID>R-7</ram:ID><ram:TypeCode>380</ram:TypeCode></rsm:ExchangedDocument><rsm:SupplyChainTradeTransaction><ram:ApplicableHeaderTradeAgreement><ram:SellerTradeParty><ram:Name>Musterbau GmbH</ram:Name><ram:SpecifiedTaxRegistration><ram:ID schemeID="VA">DE123456789</ram:ID></ram:SpecifiedTaxRegistration></ram:SellerTradeParty>${buyer}</ram:ApplicableHeaderTradeAgreement><ram:ApplicableHeaderTradeSettlement><ram:InvoiceCurrencyCode>EUR</ram:InvoiceCurrencyCode></ram:ApplicableHeaderTradeSettlement></rsm:SupplyChainTradeTransaction></rsm:CrossIndustryInvoice>`;

describe('buyer of a CII invoice (German and French suppliers)', () => {
  it('reads the buyer trade party the way the UBL reader reads the customer party', () => {
    const r = recognizeXml(cii(`<ram:BuyerTradeParty><ram:Name>Vzorová dielňa, s.r.o.</ram:Name><ram:SpecifiedLegalOrganization><ram:ID>45551235</ram:ID></ram:SpecifiedLegalOrganization><ram:PostalTradeAddress><ram:PostcodeCode>01001</ram:PostcodeCode><ram:LineOne>Lipová 12</ram:LineOne><ram:CityName>Žilina</ram:CityName><ram:CountryID>SK</ram:CountryID></ram:PostalTradeAddress><ram:SpecifiedTaxRegistration><ram:ID schemeID="FC">2021111114</ram:ID></ram:SpecifiedTaxRegistration></ram:BuyerTradeParty>`), ctx);
    expect(r.fields).toMatchObject({ supplierName: 'Musterbau GmbH', buyerName: 'Vzorová dielňa, s.r.o.', buyerIco: '45551235', buyerDic: '2021111114' });
    expect(r.fields.buyerAddress).toEqual({ street: 'Lipová 12', city: 'Žilina', zip: '01001', country: 'SK' });
    expect(r.fields.ico).toBeUndefined();
  });

  it('has no buyer fields when the invoice names no buyer', () => {
    expect(recognizeXml(cii(''), ctx).fields.buyerName).toBeUndefined();
  });
});

describe('buyer snapshot', () => {
  it('is made from the buyer fields, and is null without a name so the caller asks', () => {
    const f = buyer(STACKED);
    expect(buyerSnapshot(f)).toMatchObject({ name: 'Vzorová dielňa, s.r.o.', ico: '45551235', dic: '2021111114', icDph: null, vatPayer: false, address: { city: 'Žilina', country: 'SK' } });
    expect(buyerSnapshot({})).toBeNull();
  });
});
