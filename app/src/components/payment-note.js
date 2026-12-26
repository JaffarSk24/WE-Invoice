// The note of a payment as people read it. An import keeps the payment method
// of its source in the note as it came (card, deposit_setoff), so the change
// stays traceable; the screens read such a code out in words.
import { t } from '../i18n/index.js';

const SOURCE_CODES = new Set(['card', 'card_pay', 'comfort_pay', 'transfer', 'bank_transfer', 'qr', 'deposit_setoff']);
// These two say nothing more than the method shown beside them.
const PLAIN = Object.freeze({ card: 'CARD', transfer: 'TRANSFER' });

export function paymentNote(payment) {
  const note = payment?.note || '';
  const code = note.toLowerCase();
  if (!SOURCE_CODES.has(code)) return note;
  return PLAIN[code] === payment.method ? '' : t(`documents.payment.source.${code}`);
}
