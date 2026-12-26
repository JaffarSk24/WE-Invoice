// The car of the company in Settings: how it is used decides the VAT
// deducted on fuel and running costs and the part that is no tax cost
// (packages/core/tax/car-use.js). The review of the first such purchase asks
// the same; here the answer is changed, and every purchase still waiting
// takes it. A processed purchase stays as it is.
import { carUseOf } from '@we-invoice/core';
import { h, icon } from '../../ui/dom.js';
import { t } from '../../i18n/index.js';
import { showToast, showError } from '../../ui/toast.js';
import { saveCompanyPatch, companyStore } from './company-section-store.js';
import { carUseControl, carMatters, applyCarUseToWaiting } from '../purchase/receipt-car.js';

/** The block of the car; null for a company the answer changes nothing for. */
export function carUseBlock(company, { demo = false } = {}) {
  if (!carMatters(company)) return null;
  const current = carUseOf(company.carUse);
  const control = carUseControl({ value: current, payer: company.vatMode === 'PAYER', name: 'settings-car-use' });
  const none = h('p', { class: 'muted small', hidden: Boolean(current) }, t('receipts.car.settings.none'));
  const save = async () => {
    const chosen = control.value();
    const use = carUseOf(chosen);
    if (!use) { showToast(t(chosen ? 'receipts.car.badShare' : 'receipts.car.chooseFirst'), { type: 'error' }); return; }
    try {
      const store = companyStore();
      if (!(await saveCompanyPatch({ carUse: use }, { store }))) return;
      await applyCarUseToWaiting(store);
      none.hidden = true;
      showToast(t('receipts.car.settings.saved'), { type: 'success' });
    } catch (e) {
      showError(e);
    }
  };
  return h('section', { class: 'company-car', id: 'company-car-use', 'aria-labelledby': 'company-car-use-title' },
    h('h3', { class: 'settings-subtitle', id: 'company-car-use-title' }, t('receipts.car.title')),
    h('p', { class: 'muted' }, t('receipts.car.settings.intro')), none, control.el,
    h('div', { class: 'form-actions' }, h('button', { type: 'button', class: 'btn', id: 'company-car-use-save', disabled: demo, onclick: save }, icon('check'), t('common.save'))));
}
