import { describe, it, expect } from 'vitest';
import { paymentNote } from './payment-note.js';
import { t } from '../i18n/index.js';

describe('paymentNote', () => {
  it('reads a code of the source out in words', () => {
    const text = paymentNote({ method: 'OFFSET', note: 'deposit_setoff' });
    expect(text).toBe(t('documents.payment.source.deposit_setoff'));
    expect(text).not.toContain('_');
    expect(paymentNote({ method: 'CARD', note: 'CARD_PAY' })).toBe(t('documents.payment.source.card_pay'));
  });

  it('drops a code that only repeats the method and keeps what a person wrote', () => {
    expect(paymentNote({ method: 'CARD', note: 'card' })).toBe('');
    expect(paymentNote({ method: 'CASH', note: 'card' })).toBe(t('documents.payment.source.card'));
    expect(paymentNote({ method: 'CASH', note: 'ID 2026001' })).toBe('ID 2026001');
    expect(paymentNote({ method: 'CASH' })).toBe('');
  });
});
