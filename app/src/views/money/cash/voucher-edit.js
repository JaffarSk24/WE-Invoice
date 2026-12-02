// Correcting the texts of a saved cash voucher: the purpose, the name of
// the party (received from, paid to) and its contact. The date and the
// amount are shown, not edited: amount, date, kind, cash desk, number and
// VAT change only by cancelling the voucher and entering it again, and
// operations.js refuses anything else. The change log gets the old and
// new values.
import { h } from '../../../ui/dom.js';
import { openModal } from '../../../ui/modal.js';
import { t } from '../../../i18n/index.js';
import { showToast } from '../../../ui/toast.js';
import { textField } from '../../../components/fields.js';
import { moneyState } from '../shared/data.js';
import { canWrite, guarded } from '../shared/write.js';
import { money, day } from '../shared/format.js';
import { editVoucherText } from './operations.js';
import { contactPicker } from './voucher-vat.js';

export function openVoucherEdit(voucher) {
  const state = moneyState();
  if (!canWrite(state)) return;
  const party = voucher.kind === 'CASH_IN' ? voucher.buyer : voucher.seller;
  let contactId = voucher.contactId || null;
  const purpose = textField({ label: t('cash.voucher.purpose'), value: voucher.lines?.[0]?.name || '', required: true });
  const name = textField({ label: t(voucher.kind === 'CASH_IN' ? 'cash.voucher.partnerIn' : 'cash.voucher.partnerOut'), value: party?.name || '' });
  name.input.addEventListener('input', () => { contactId = null; });
  const picker = contactPicker(state, (contact) => { contactId = contact.id; name.input.value = contact.name || ''; });
  openModal({
    title: t('cash.voucher.editTitle', { number: voucher.number }),
    body: h('div', { class: 'form-grid voucher-form' },
      h('p', { class: 'muted voucher-edit-fixed' }, `${day(voucher.issueDate)}: ${money(voucher.totals?.payable, voucher.currency)}`),
      purpose.el, picker ? picker.el : null, name.el,
      h('p', { class: 'field-hint' }, t('cash.voucher.editHint'))),
    actions: [
      { label: t('common.cancel'), onClick: (m) => m.close() },
      {
        label: t('common.save'), kind: 'primary', onClick: async (m) => {
          if (!purpose.value()) { purpose.setError(t('cash.voucher.purposeRequired')); return; }
          m.close();
          const saved = await guarded(store => editVoucherText(store, voucher.id, { purpose: purpose.value(), partnerName: name.value(), contactId }));
          if (saved) showToast(t('cash.voucher.edited', { number: voucher.number }), { type: 'success' });
        }
      }
    ]
  });
}
