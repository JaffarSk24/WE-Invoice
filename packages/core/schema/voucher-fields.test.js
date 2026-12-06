// The fields the cash desk writes on a cash voucher (CASH_IN, CASH_OUT): the
// document and payment it pays, or the bank line it was booked from, and
// whether a receipt that pays no document is also recorded in eKasa.
import { describe, it, expect } from 'vitest';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { SCHEMAS } from './index.js';

const ajv = new Ajv2020({ allErrors: true, strict: false });
addFormats(ajv);
const NOW = '2027-01-31T10:00:00.000Z';
const line = { id: 'l1', name: 'Hosting', qty: '1', unitPrice: '120.00', vatCategory: 'O' };
const doc = { id: 'd1', createdAt: NOW, updatedAt: NOW, kind: 'CASH_OUT', status: 'ISSUED', currency: 'EUR', lines: [line] };

describe('cash voucher fields', () => {
  const vDoc = ajv.compile(SCHEMAS.Document);

  it('a cash voucher points to the document and payment it pays, or to the bank line it was booked from', () => {
    const voucher = { ...doc, paysDocId: 'd9', paymentId: 'p1', bankTxId: null, ekasaSale: false };
    expect(vDoc(voucher), JSON.stringify(vDoc.errors)).toBe(true);
    expect(vDoc({ ...voucher, paysDocId: null, paymentId: null, bankTxId: 't1' })).toBe(true);
    expect(vDoc({ ...voucher, paysDocId: { docId: 'd9' } })).toBe(false);
    expect(vDoc({ ...voucher, ekasaSale: 'yes' })).toBe(false);
  });
});
