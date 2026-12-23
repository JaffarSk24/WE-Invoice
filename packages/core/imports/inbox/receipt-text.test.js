// The receipt id or OKP read from printed text when the QR code failed.
// Invented ids only, never a real receipt.
import { describe, it, expect } from 'vitest';
import { receiptFromText } from './receipt-text.js';
import { recognizeFound } from './recognize.js';

const HEX = '0123456789ABCDEF0123456789ABCDEF';

describe('receipt id from text', () => {
  it('reads a clean labelled id', () => {
    expect(receiptFromText(`ID dokladu: O-${HEX}\nSpolu 4,20`)).toEqual({ kind: 'ONLINE', receiptId: `O-${HEX}`, source: 'text' });
  });

  it('joins an id split over two lines', () => {
    expect(receiptFromText(`ID dokladu:\nO-0123456789ABCDEF\n0123456789ABCDEF\nDakujeme`).receiptId).toBe(`O-${HEX}`);
  });

  it('reads a 0- prefix as O- and keeps V-', () => {
    expect(receiptFromText(`0-${HEX}`).receiptId).toBe(`O-${HEX}`);
    expect(receiptFromText(`V-${HEX}`).receiptId).toBe(`V-${HEX}`);
  });

  it('maps O, S, I and other letters that are no hex digits', () => {
    expect(receiptFromText('O-O123456789ABCDEFO123456789ABCDEF').receiptId).toBe(`O-${HEX}`);
    expect(receiptFromText('O-0I234S6789ABCDEF0l23456789ABCDEF').receiptId).toBe('O-0123456789ABCDEF0123456789ABCDEF');
  });

  it('keeps B and D as they are', () => {
    expect(receiptFromText('O-BBBBDDDD0123456789ABCDEF01234567').receiptId).toBe('O-BBBBDDDD0123456789ABCDEF01234567');
  });

  it('refuses 31 or 33 digits', () => {
    expect(receiptFromText(`O-${HEX.slice(1)}`)).toBeNull();
    expect(receiptFromText(`O-${HEX.slice(1)}\nDátum 01.02.2026`)).toBeNull();
    expect(receiptFromText(`O-${HEX}A`)).toBeNull();
  });

  it('reads a bare id without a label and prefers the labelled of two', () => {
    expect(receiptFromText(`Nákup\nO-${HEX}`).receiptId).toBe(`O-${HEX}`);
    const other = 'FEDCBA9876543210FEDCBA9876543210';
    expect(receiptFromText(`O-${other}\nID dokladu: O-${HEX}`).receiptId).toBe(`O-${HEX}`);
    expect(receiptFromText(`O-${other}\nO-${HEX}`)).toBeNull();
  });

  it('reads an OKP with confusions and the offline details', () => {
    const text = 'Kód pokladnice: 88812345678901234\n12.03.2026 14:05:09\nČíslo dokladu: 57\nOKP: 0A1B2C3D-4E5F6O71-8293A4B5-C6D7E8F9-OI234S67';
    expect(receiptFromText(text, { total: '4.20' })).toEqual({
      kind: 'OFFLINE', receiptId: null, okp: '0A1B2C3D-4E5F6071-8293A4B5-C6D7E8F9-01234567',
      cashRegisterCode: '88812345678901234', issueDate: '2026-03-12', issueTime: '14:05:09', receiptNumber: '57', amount: '4.20', source: 'text'
    });
  });

  it('finds nothing in an invoice', () => {
    expect(receiptFromText('Faktúra 20260033\nObchod s.r.o.\nSpolu 120,00 EUR')).toBeNull();
    expect(receiptFromText('')).toBeNull();
  });
});

describe('recognition of a receipt without a readable QR', () => {
  it('takes the printed id as an online receipt', () => {
    const r = recognizeFound({ qr: [], ocrText: `Pokladničný doklad\nObchod s.r.o.\nID dokladu: O-${HEX}\nSpolu 4,20 EUR` }, {});
    expect(r.receipt).toEqual({ kind: 'ONLINE', receiptId: `O-${HEX}`, source: 'text' });
    expect(r.fields.kind).toBe('EXPENSE_RECEIPT');
  });

  it('keeps the QR receipt when there is one', () => {
    const r = recognizeFound({ qr: ['O-FEDCBA9876543210FEDCBA9876543210'], ocrText: `ID dokladu: O-${HEX}` }, {});
    expect(r.receipt.receiptId).toBe('O-FEDCBA9876543210FEDCBA9876543210');
  });
});
