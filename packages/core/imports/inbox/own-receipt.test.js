// The company's own eKasa receipt told from the paper alone. Invented companies and receipts.
import { describe, it, expect } from 'vitest';
import { registerOwner, isOwnRegister, invoiceNumberOnReceipt, namedDocuments } from './own-receipt.js';
import { receiptOfInvoice } from './receipt-link.js';
import { recognizeFound } from './recognize.js';
import { paymentForReceipt } from '../../payments/ekasa-receipts.js';

const company = { name: 'Skúšobná s. r. o.', ico: '36123455', dic: '2020123402' };
const ID = 'V-0123456789ABCDEF0123456789ABCDEF';
const paper = ({ dic = company.dic, number = 'FA20270001', extra = '' } = {}) => `ÚHRADA FAKTÚRY č. 0001\nSkúšobná s. r. o.\nPrenosná pokladnica\nDIČ: ${dic}\nIČO: 36123455\nKód pokladnice: 999${dic}0001\n01.02.2027 15:39:31\nID dokladu: ${ID}\nOKP: 0a1b2c3d-4e5f6071-8293a4b5-c6d7e8f9-01234567  OVERTE DOKLAD\nČíslo faktúry: ${number}\n${extra}SPOLU NA ÚHRADU:  400,00 €`;
const invoice = (over = {}) => ({ id: 'i1', kind: 'INVOICE', status: 'ISSUED', number: 'FA20270001', vs: '20270001', totals: { gross: '400.00', payable: '400.00' }, payments: [], ...over });
const readOf = (text, qr = [ID]) => recognizeFound({ xml: [], qr, text, ocrText: '' }, { company, today: '2027-02-01' });

describe('the register code of a receipt', () => {
  it('carries the DIČ of the owner', () => {
    expect(registerOwner(null, paper())).toBe('2020123402');
    expect(registerOwner({ cashRegisterCode: '88820201234020001' }, '')).toBe('2020123402');
    expect(registerOwner(null, 'Kód pokladnice: 12345678901234567')).toBeNull();
    expect(isOwnRegister(null, paper(), company)).toBe(true);
    expect(isOwnRegister(null, paper({ dic: '2055667702' }), company)).toBe(false);
    expect(isOwnRegister(null, paper(), { dic: '' })).toBe(false);
    expect(isOwnRegister(null, '', company)).toBe(false);
  });
});

describe('the invoice a receipt names', () => {
  it('reads the printed number up to the end of the line or the next column', () => {
    expect(invoiceNumberOnReceipt(paper())).toBe('FA20270001');
    expect(invoiceNumberOnReceipt('Cislo faktury FA 2027/01  Spolu 5')).toBe('FA 2027/01');
    expect(invoiceNumberOnReceipt('ÚHRADA FAKTÚRY č. 0001')).toBeNull();
    expect(invoiceNumberOnReceipt('Číslo faktúry:\nSpolu 5')).toBeNull();
    const ids = (printed, docs = [invoice()]) => namedDocuments(printed, docs).map(d => d.id);
    expect(ids('fa 20270001')).toEqual(['i1']);
    expect(ids('20270001')).toEqual(['i1']);
    expect(ids('20270002')).toEqual([]);
    expect(ids(null, [{ id: 'x', number: null, vs: null }])).toEqual([]);
    // The number wins over the symbol another document shares.
    expect(ids('20270001', [invoice(), invoice({ id: 'i2', number: '20270001', vs: '5' })])).toEqual(['i2']);
  });

  it('is found also when the QR code put the id of the receipt in place of the number', () => {
    expect(readOf(paper()).fields.number).toBe(ID);
    expect(receiptOfInvoice(readOf(paper()), paper(), [invoice()], company)).toEqual({
      documentId: 'i1', payment: { date: '2027-02-01', amount: '400.00', method: 'CASH', source: 'CASH', ekasaReceiptId: ID, ekasaOkp: '0A1B2C3D-4E5F6071-8293A4B5-C6D7E8F9-01234567' }
    });
  });

  it('takes the form of payment from the invoice when the receipt names none', () => {
    const method = (extra, paymentMethod) => receiptOfInvoice(readOf(paper({ extra })), paper({ extra }), [invoice({ paymentMethod })], company).payment.method;
    expect(method('', 'CARD')).toBe('CARD');
    expect(method('', 'TRANSFER')).toBe('CASH');
    expect(method('Hotovosť 400,00\n', 'CARD')).toBe('CASH');
  });

  it('offers no second payment of a paid invoice, and nothing for the register of another company', () => {
    const paid = invoice({ payments: [{ amount: '400.00' }] });
    expect(receiptOfInvoice(readOf(paper()), paper(), [paid], company)).toBeNull();
    // Nothing left to pay after an advance, or paid without a payment line.
    expect(receiptOfInvoice(readOf(paper()), paper(), [invoice({ totals: { gross: '400.00', payable: '0.00' } })], company)).toBeNull();
    expect(receiptOfInvoice(readOf(paper()), paper(), [invoice({ status: 'PAID' })], company)).toBeNull();
    expect(receiptOfInvoice(readOf(paper()), paper(), [invoice({ currency: 'CZK', totals: { gross: '10000.00', payable: '10000.00' } })], company)).toBeNull();
    const other = paper({ dic: '2055667702' });
    expect(receiptOfInvoice(readOf(other), other, [invoice()], company)).toBeNull();
  });
});

describe('the payment a receipt confirms', () => {
  const payment = { id: 'p', method: 'CASH', amount: '400.00', date: '2027-02-01' };
  const receipt = { receiptId: ID, issuedAt: '2027-02-01T12:00:00.000Z', totals: { total: '400.00' } };
  it('is one of the invoice it names, never that of another invoice for the same amount', () => {
    const other = invoice({ id: 'i2', number: 'FA20270002', vs: '20270002', payments: [payment] });
    expect(paymentForReceipt(receipt, [invoice(), other]).doc.id).toBe('i2');
    expect(paymentForReceipt({ ...receipt, invoiceNumber: 'FA20270001' }, [invoice(), other])).toBeNull();
    expect(paymentForReceipt({ ...receipt, invoiceNumber: 'FA20270002' }, [invoice({ payments: [payment] }), other]).doc.id).toBe('i2');
    // A number that is in no book is no reason to take the payment of another invoice.
    expect(paymentForReceipt({ ...receipt, invoiceNumber: '999' }, [invoice(), other])).toBeNull();
  });

  it('needs the day of the receipt or the invoice it names, not the amount alone', () => {
    const old = invoice({ payments: [{ ...payment, date: '2025-03-01' }] });
    expect(paymentForReceipt({ ...receipt, issuedAt: null }, [old])).toBeNull();
    expect(paymentForReceipt({ ...receipt, issuedAt: null, invoiceNumber: 'FA20270001' }, [old]).payment.id).toBe('p');
  });

  it('never takes a payment that carries another receipt, also one known only by its OKP', () => {
    const carried = invoice({ payments: [{ ...payment, ekasaOkp: 'AAAAAAAA-5E6F7A8B-9C0D1E2F-3A4B5C6D-7E8F9A0B' }] });
    expect(paymentForReceipt(receipt, [carried])).toBeNull();
    expect(paymentForReceipt({ ...receipt, okp: 'bbbbbbbb-5e6f7a8b-9c0d1e2f-3a4b5c6d-7e8f9a0b' }, [carried])).toBeNull();
    expect(paymentForReceipt({ ...receipt, okp: 'aaaaaaaa-5e6f7a8b-9c0d1e2f-3a4b5c6d-7e8f9a0b' }, [carried]).payment.id).toBe('p');
  });
});
