// Correcting the texts of a saved cash voucher: the purpose, the name of
// the party (received from, paid to) and its contact. The date and the
// amount are shown, not edited: amount, date, kind, cash desk, number and
// VAT change only by cancelling the voucher and entering it again, and
// operations.js refuses anything else. The change log gets the old and
// new values. The dialog closes only once the correction is stored: a
// refusal (another IČ DPH on a voucher with VAT, a closed VAT period, a
// voucher cancelled meanwhile) is said on the form, and what was typed
// stays.
import { h } from '../../../ui/dom.js';
import { openModal } from '../../../ui/modal.js';
import { t } from '../../../i18n/index.js';
import { showToast } from '../../../ui/toast.js';
import { textField } from '../../../components/fields.js';
import { moneyState } from '../shared/data.js';
import { getStore } from '../../../store/index.js';
import { canWrite } from '../shared/write.js';
import { money, day } from '../shared/format.js';
import { editVoucherText } from './operations.js';
import { contactPicker } from './voucher-vat.js';

// The message of a refusal: its code's text, else the general one.
function errorText(e) {
  const key = `errors.${(e && e.code) || ''}`;
  const text = t(key);
  return text === key ? t('errors.UNKNOWN') : text;
}

export function openVoucherEdit(voucher) {
  const state = moneyState();
  if (!canWrite(state)) return;
  const party = voucher.kind === 'CASH_IN' ? voucher.buyer : voucher.seller;
  let contactId = voucher.contactId || null;
  const purpose = textField({ label: t('cash.voucher.purpose'), value: voucher.lines?.[0]?.name || '', required: true });
  const name = textField({ label: t(voucher.kind === 'CASH_IN' ? 'cash.voucher.partnerIn' : 'cash.voucher.partnerOut'), value: party?.name || '' });
  name.input.addEventListener('input', () => { contactId = null; });
  const picker = contactPicker(state, (contact) => { contactId = contact.id; name.input.value = contact.name || ''; });
  const error = h('p', { class: 'field-error voucher-edit-error', role: 'alert', hidden: true });
  let saving = false;
  openModal({
    title: t('cash.voucher.editTitle', { number: voucher.number }),
    body: h('div', { class: 'form-grid voucher-form' },
      h('p', { class: 'muted voucher-edit-fixed' }, `${day(voucher.issueDate)}: ${money(voucher.totals?.payable, voucher.currency)}`),
      purpose.el, picker ? picker.el : null, name.el,
      h('p', { class: 'field-hint' }, t('cash.voucher.editHint')), error),
    actions: [
      { label: t('common.cancel'), onClick: (m) => m.close() },
      {
        label: t('common.save'), kind: 'primary', onClick: async (m) => {
          if (!purpose.value()) { purpose.setError(t('cash.voucher.purposeRequired')); return; }
          if (saving) return;
          saving = true;
          error.hidden = true;
          try {
            await editVoucherText(getStore(), voucher.id, { purpose: purpose.value(), partnerName: name.value(), contactId });
          } catch (e) {
            console.error(e);
            error.textContent = errorText(e);
            error.hidden = false;
            return;
          } finally {
            saving = false;
          }
          m.close();
          showToast(t('cash.voucher.edited', { number: voucher.number }), { type: 'success' });
        }
      }
    ]
  });
}
