// A cash receipt that repeats the number of an invoice already read is the
// payment of that invoice, not a second invoice. Invented documents shaped
// like the real case: one receipt embeds the invoice, another prints it.
import { describe, it, expect } from 'vitest';
import { receiptOfInvoice, isReceiptText } from './receipt-link.js';

const invoice = { id: 'd1', kind: 'RECEIVED_INVOICE', number: '20260033', totals: { gross: '1200.00' } };
const receipt = 'Pokladničný doklad\nDoklad č. 20260033\nSpolu 1200.00 EUR\nOKP: 0A1B2C3D-4E5F6071-8293A4B5-C6D7E8F9-01234567\nO-0123456789ABCDEF0123456789ABCDEF';
const rec = (over = {}) => ({ fields: { number: '20260033', total: '1200.00', issueDate: '2026-05-04', ...over } });

describe('receipt of an invoice already read', () => {
  it('links the receipt as the payment of the invoice with its receipt id and OKP', () => {
    expect(receiptOfInvoice(rec(), receipt, [invoice])).toEqual({
      documentId: 'd1',
      payment: { date: '2026-05-04', amount: '1200.00', method: 'CASH', source: 'CASH', ekasaReceiptId: 'O-0123456789ABCDEF0123456789ABCDEF', ekasaOkp: '0A1B2C3D-4E5F6071-8293A4B5-C6D7E8F9-01234567' }
    });
  });

  it('leaves an invoice alone: no receipt title, another number, another total or two candidates', () => {
    expect(receiptOfInvoice(rec(), 'Faktúra 20260033\nSpolu 1200.00', [invoice])).toBeNull();
    expect(receiptOfInvoice(rec({ number: '20260034' }), receipt, [invoice])).toBeNull();
    expect(receiptOfInvoice(rec({ total: '1201.00' }), receipt, [invoice])).toBeNull();
    expect(receiptOfInvoice(rec(), receipt, [invoice, { ...invoice, id: 'd2' }])).toBeNull();
    expect(receiptOfInvoice(rec(), receipt, [])).toBeNull();
    expect(receiptOfInvoice({ fields: {} }, receipt, [invoice])).toBeNull();
  });

  it('never offers an issued invoice of the company, and leaves a receipt of another supplier alone', () => {
    expect(receiptOfInvoice(rec(), receipt, [{ ...invoice, kind: 'INVOICE' }])).toBeNull();
    const seller = { ico: '45551235' };
    expect(receiptOfInvoice(rec({ ico: '99999999' }), receipt, [{ ...invoice, seller }])).toBeNull();
    expect(receiptOfInvoice(rec({ ico: '45551235' }), receipt, [{ ...invoice, seller }])).not.toBeNull();
    expect(receiptOfInvoice(rec({ ico: '99999999' }), receipt, [invoice])).not.toBeNull();
  });

  it('links a receipt of the company\'s own register only to its own issued invoice', () => {
    const company = { ico: '45551235' };
    const issued = { ...invoice, id: 'i1', kind: 'INVOICE' };
    const own = rec({ ico: '45 551 235' });
    expect(receiptOfInvoice(own, receipt, [issued], company).documentId).toBe('i1');
    expect(receiptOfInvoice(own, receipt, [invoice], company)).toBeNull();
    expect(receiptOfInvoice(rec({ ico: '99999999' }), receipt, [issued], company)).toBeNull();
    expect(receiptOfInvoice(own, receipt, [issued])).toBeNull();
    // A receipt whose IČO was not read is still known as the company's own by its DIČ.
    const byDic = rec({ dic: '2023456789' });
    expect(receiptOfInvoice(byDic, receipt, [issued], { ...company, dic: '2023456789' }).documentId).toBe('i1');
    expect(receiptOfInvoice(byDic, receipt, [issued], { ...company, dic: '2029999999' })).toBeNull();
    // Read with the company known, the text leaves the company's own ids out of the fields; the ids printed on the receipt tell it then.
    const printed = `${receipt}\nIČO: 45 551 235`;
    expect(receiptOfInvoice(rec(), printed, [issued], company).documentId).toBe('i1');
    expect(receiptOfInvoice(rec({ ico: '99999999' }), printed, [issued], company)).toBeNull();
    expect(receiptOfInvoice(rec(), receipt, [issued], company)).toBeNull();
  });

  it('reads a title broken over two lines and in capitals', () => {
    expect(isReceiptText('POKLADNIČNÝ\n  DOKLAD\nOKP: 1')).toBe(true);
  });

  it('reads a portable register receipt', () => {
    expect(isReceiptText('Prenosná pokladnica\nKód pokladnice: 12345678901234567\nOKP: 0a1b2c3d-4e5f6071-8293a4b5-c6d7e8f9-01234567')).toBe(true);
    expect(receiptOfInvoice(rec(), 'Prenosná pokladnica\nOKP: 0a1b2c3d-4e5f6071-8293a4b5-c6d7e8f9-01234567', [invoice]).payment.ekasaOkp).toBe('0A1B2C3D-4E5F6071-8293A4B5-C6D7E8F9-01234567');
  });

  it('knows a receipt by its title and an id or OKP, not by the title alone', () => {
    expect(isReceiptText(receipt)).toBe(true);
    expect(isReceiptText('Pokladničný doklad bez údajov')).toBe(false);
    expect(isReceiptText('OKP: 1')).toBe(false);
  });

  it('links a card receipt as a card payment, not as cash', () => {
    const card = receipt.replace('Spolu 1200.00 EUR', 'Spolu 1200.00 EUR\nPlatba kartou 1200.00');
    expect(receiptOfInvoice(rec(), card, [invoice]).payment.method).toBe('CARD');
    const cash = receipt.replace('Spolu 1200.00 EUR', 'Spolu 1200.00 EUR\nHotovosť 1200.00');
    expect(receiptOfInvoice(rec(), cash, [invoice]).payment.method).toBe('CASH');
    expect(receiptOfInvoice(rec(), receipt, [invoice]).payment.method).toBe('CASH');
  });

  it('links a receipt of the payable after an advance or of part of the invoice', () => {
    const advance = { ...invoice, totals: { gross: '1200.00', payable: '1000.00' } };
    expect(receiptOfInvoice(rec({ total: '1000.00' }), receipt, [advance])?.documentId).toBe('d1');
    expect(receiptOfInvoice(rec({ total: '600.00' }), receipt, [invoice])?.payment.amount).toBe('600.00');
    expect(receiptOfInvoice(rec({ total: '1300.00' }), receipt, [invoice])).toBeNull();
    const part = { ...invoice, payments: [{ amount: '900.00' }] };
    expect(receiptOfInvoice(rec({ total: '600.00' }), receipt, [part])).toBeNull();
    expect(receiptOfInvoice(rec({ total: '300.00' }), receipt, [part])?.documentId).toBe('d1');
  });
});

describe('a receipt already in the books', async () => {
  const { findReceiptDuplicate } = await import('./receipt-link.js');
  const id = 'O-0123456789ABCDEF0123456789ABCDEF';
  const okp = '0A1B2C3D-4E5F6071-8293A4B5-C6D7E8F9-01234567';
  it('finds a document read from the receipt, by id or OKP', () => {
    expect(findReceiptDuplicate([{ id: 'a', status: 'TO_PROCESS', inbox: { receiptId: id } }], { receiptId: id.toLowerCase() })).toEqual({ documentId: 'a', paymentId: null });
    expect(findReceiptDuplicate([{ id: 'a', status: 'PROCESSED', inbox: { okp } }], { okp })).toEqual({ documentId: 'a', paymentId: null });
  });
  it('finds a payment that records it', () => {
    const doc = { id: 'b', status: 'PAID', payments: [{ id: 'p1', ekasaReceiptId: id }] };
    expect(findReceiptDuplicate([doc], { receiptId: id })).toEqual({ documentId: 'b', paymentId: 'p1' });
  });
  it('ignores a cancelled document and an empty key', () => {
    expect(findReceiptDuplicate([{ id: 'a', status: 'CANCELLED', inbox: { receiptId: id } }], { receiptId: id })).toBeNull();
    expect(findReceiptDuplicate([{ id: 'a', status: 'TO_PROCESS', inbox: { receiptId: null } }], {})).toBeNull();
  });
});
