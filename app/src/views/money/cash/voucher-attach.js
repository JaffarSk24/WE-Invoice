// Documents attached to a cash voucher (a scan or photo of the receipt).
// A voucher is a document, so it reuses the attachments of documents
// (editor/attachments.js): the file stays on the device and syncs to
// Google Drive, the voucher keeps its id, name, type and size. The new
// voucher dialog offers a file field; the voucher's dialog opens what is
// attached.
import { h, icon } from '../../../ui/dom.js';
import { t } from '../../../i18n/index.js';
import { textField } from '../../../components/fields.js';
import { MAX_ATTACHMENT_BYTES, attachmentError } from '../../editor/attachments.js';
import { openAttachment, sizeText } from '../../editor/attachments-panel.js';

/** The file field of the new voucher dialog. */
export function attachField() {
  const field = textField({ label: t('cash.voucher.attach'), type: 'file', hint: t('cash.voucher.attachHint', { max: sizeText(MAX_ATTACHMENT_BYTES) }), attrs: { multiple: true } });
  field.input.classList.add('voucher-attach');
  field.input.addEventListener('change', () => field.setError(null));
  const files = () => Array.from(field.input.files || []);
  // The first file that may not be attached shows its reason; true when all may.
  const validate = () => {
    const code = files().map(attachmentError).find(Boolean);
    field.setError(code ? t(`errors.${code}`) : null);
    return !code;
  };
  return { el: field.el, files, validate };
}

/** The attachments of a voucher with a button to open each, or null when it has none. */
export function voucherAttachments(voucher, { open = openAttachment } = {}) {
  const records = voucher.attachments || [];
  if (!records.length) return null;
  return h('div', { class: 'voucher-attachments' },
    h('p', { class: 'muted' }, t('cash.voucher.attachments')),
    h('ul', { class: 'attachment-list' }, records.map(record => h('li', { class: 'attachment-row' },
      h('button', { type: 'button', class: 'btn btn-ghost btn-sm attachment-open', 'aria-label': t('cash.voucher.openAttachment', { name: record.name }), onclick: () => open(record) },
        icon('eye'), record.name),
      h('span', { class: 'muted small' }, sizeText(record.size))))));
}
