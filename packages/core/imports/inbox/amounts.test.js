// The net, VAT and total of a received invoice: a recap whose base and VAT
// stand on lines of their own beside a payment box (as O2 prints it), and
// the missing one of the three worked out from the other two, also when
// they come from different sources (the total from the QR code, the VAT
// from the text).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { encodePayBySquare } from '../../paybysquare/pay.js';
import { extractInvoiceFields, recognizeFound, mergeRecognitions, draftFromRecognition, emptyRecognition } from './index.js';
import { setField } from './result.js';

const text = readFileSync(new URL('../../../../tests/fixtures/inbox/text/sk-invoice-split-recap.txt', import.meta.url), 'utf8');
const company = { ico: '36123455', dic: '2020123402', icDph: 'SK2020123402', bankAccounts: [] };

describe('amounts of a received invoice', () => {
  it('reads the base printed with its rate, beside a payment box', () => {
    const r = extractInvoiceFields(text, { today: '2026-12-10', source: 'text' });
    expect([r.fields.net, r.fields.vat, r.fields.total]).toEqual(['2.44', '0.56', '3.00']);
    expect(r.fields.breakdown).toEqual([{ category: 'S', rate: '23', base: '2.44', vat: '0.56' }]);
  });

  it('never takes the total as the base when the QR code pays it', () => {
    const qr = encodePayBySquare({ iban: 'SK1109000000000630964920', amount: '3.00', vs: '80000001', beneficiary: 'O2 Slovakia s.r.o.' });
    const r = recognizeFound({ qr: [qr], text }, { company, today: '2026-12-10' });
    expect([r.fields.net, r.fields.vat, r.fields.total]).toEqual(['2.44', '0.56', '3.00']);
    const doc = draftFromRecognition(r, { company, today: '2026-12-10' });
    expect([doc.totals.net, doc.totals.vat, doc.totals.payable]).toEqual(['2.44', '0.56', '3.00']);
  });

  it('works out the missing amount from the other two, shown as read from the text', () => {
    const fromQr = setField(emptyRecognition('PAY_BY_SQUARE'), 'total', '3.00', 'qr', 1);
    const fromText = setField(emptyRecognition('TEXT'), 'vat', '0.56', 'text', 0.75);
    const r = mergeRecognitions(fromQr, fromText);
    expect(r.fields.net).toBe('2.44');
    expect(r.sources.net).toBe('text');
    expect(r.fieldConfidence.net).toBeLessThanOrEqual(0.75);

    const vat = mergeRecognitions(setField(emptyRecognition('TEXT'), 'net', '100.00', 'text', 0.9), fromQr);
    expect(vat.fields.vat).toBe(undefined);
    const both = mergeRecognitions(setField(emptyRecognition('TEXT'), 'net', '2.44', 'text', 0.9), fromQr);
    expect(both.fields.vat).toBe('0.56');
    expect(mergeRecognitions(fromQr).fields.net).toBe(undefined);
  });
});
