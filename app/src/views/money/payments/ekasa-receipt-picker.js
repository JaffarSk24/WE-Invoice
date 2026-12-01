// "Load the receipt from VRP2" in the eKasa windows of a payment: the PDF
// (or a picture) of the receipt fills the receipt ID and OKP fields, says
// what the receipt check found and whether it fits the payment, and is
// kept as an attachment of the document when the window is saved.
import { receiptMismatch, isOwnReceipt } from '@we-invoice/core';
import { h, icon, clear } from '../../../ui/dom.js';
import { t } from '../../../i18n/index.js';
import { refreshIcons } from '../../../ui/icons.js';
import { getTransport } from '../../../transport/index.js';
import { formatAmount } from '../../../components/decimal.js';
import { formatDateTime } from '../../../components/dates.js';
import { readReceiptFile, saveReceipt } from './ekasa-receipt-file.js';
import { getStore } from '../../../store/index.js';

/**
 * @param {{payment: object, company: object, receipt: {input: HTMLInputElement}, okp: {input: HTMLInputElement},
 *   transport?: object, read?: Function}} ctx
 * @returns {{el: HTMLElement, picked: () => object|null}}
 */
export function receiptPicker({ payment, company, receipt, okp, transport = null, read = readReceiptFile }) {
  let picked = null;
  const note = h('div', { class: 'ekasa-file-note', 'aria-live': 'polite' });
  const input = h('input', { type: 'file', accept: 'application/pdf,image/*', hidden: true, id: 'ekasa-receipt-file' });
  const button = h('button', { type: 'button', class: 'btn btn-sm', dataset: { action: 'ekasa-file' }, onclick: () => input.click() },
    icon('file-plus-2'), t('bank.ekasa.file'));

  function say(kind, text) {
    clear(note);
    note.append(h('p', { class: `callout ${kind === 'ok' ? 'callout-info' : 'callout-warning'} small` }, text));
  }

  input.addEventListener('change', async () => {
    const file = input.files && input.files[0];
    input.value = '';
    if (!file) return;
    button.disabled = true;
    say('ok', t('bank.ekasa.fileReading'));
    try {
      const found = await read(file, { transport: transport || safeTransport() });
      picked = found;
      receipt.input.value = found.receiptId;
      if (found.okp) okp.input.value = found.okp;
      [receipt.input, okp.input].forEach(el => el.dispatchEvent(new Event('input', { bubbles: true })));
      if (!found.checked) say('warn', t('bank.ekasa.fileUnchecked'));
      else if (company && found.seller && !isOwnReceipt(found, company)) say('warn', t('bank.ekasa.fileForeign', { name: found.seller.name || '' }));
      else {
        const problems = receiptMismatch(found, payment);
        const facts = t('bank.ekasa.fileFound', { amount: formatAmount(found.totals?.total || '0', 'EUR'), time: found.issuedAt ? formatDateTime(found.issuedAt) : '' });
        say(problems.length ? 'warn' : 'ok', [facts, ...problems.map(p => t(`bank.ekasa.${p}`))].join(' '));
      }
    } catch (e) {
      picked = null;
      console.warn('The receipt file could not be read', e);
      say('warn', t(e?.code === 'EKASA_RECEIPT_UNREADABLE' ? 'bank.ekasa.fileUnreadable' : 'errors.UNKNOWN'));
    } finally {
      button.disabled = false;
    }
  });

  const el = h('div', { class: 'ekasa-file' }, h('p', { class: 'field-hint' }, t('bank.ekasa.fileHint')), button, input, note);
  refreshIcons(el);
  return { el, picked: () => picked };
}

function safeTransport() {
  try { return getTransport(); } catch (e) { console.warn('No transport for the receipt check', e); return null; }
}

/** After the window saved the ID and OKP: keeps the picked file with the document. */
export async function keepReceiptFile(docId, paymentId, picker, fields) {
  const found = picker.picked();
  if (!found || !found.file) return;
  await saveReceipt(getStore(), docId, paymentId, { ...found, receiptId: fields.ekasaReceiptId || found.receiptId, okp: fields.ekasaOkp || found.okp });
}
