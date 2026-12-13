// A received advance tax document is told from an invoice by the three ways it arrives: UBL type code 386, ISDOC type 5 and its title in the text.
import { describe, it, expect } from 'vitest';
import { parseXml } from './xml.js';
import { readUbl, readIsdoc } from './xml-ubl.js';
import { extractInvoiceFields } from './index.js';

describe('the kind of a received advance tax document', () => {
  it('is read from UBL type code 386 and ISDOC type 5', () => {
    expect(readUbl(parseXml('<Invoice><InvoiceTypeCode>386</InvoiceTypeCode><ID>A1</ID></Invoice>')).kind).toBe('RECEIVED_ADVANCE_TAX_DOC');
    expect(readUbl(parseXml('<Invoice><InvoiceTypeCode>380</InvoiceTypeCode><ID>A1</ID></Invoice>')).kind).toBe('RECEIVED_INVOICE');
    expect(readIsdoc(parseXml('<Invoice><DocumentType>5</DocumentType><ID>A1</ID></Invoice>')).kind).toBe('RECEIVED_ADVANCE_TAX_DOC');
  });

  it('is read from its title in the text', () => {
    expect(extractInvoiceFields('Daňový doklad k prijatej platbe č. 7\nSuma 1 230,00 EUR').fields.kind).toBe('RECEIVED_ADVANCE_TAX_DOC');
    expect(extractInvoiceFields('Zálohová faktúra č. ZF7\nSuma 1 230,00 EUR').fields.kind).toBe('RECEIVED_PROFORMA');
  });
});
