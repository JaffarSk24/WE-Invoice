// The car of a purchase typed by hand. Nothing of it is in the store yet, so
// the block of the car (receipt-car.js) works on a draft kept here and on
// what the form holds: with fuel or another cost of a car the purchase asks
// how the car is used, or follows the answer of the company.
import { takesCarUse } from '@we-invoice/core';
import { applyValues, validateValues } from './review-values.js';
import { t } from '../../i18n/index.js';

/**
 * @param {object} blank  the blank document of the form
 * @param {object} form  the review form
 * @param {() => object} company
 */
export function manualCar(blank, form, company) {
  let draft = blank;

  // The document as the form gives it; while an amount or a date is missing, one line without a price says what is bought.
  function typed() {
    const values = form.values();
    const own = company();
    if (!Object.keys(validateValues(values, { company: own })).length) return applyValues(draft, values, { company: own });
    const name = values.supplierName || (values.category ? t(`purchase.category.${values.category}`) : '');
    const line = { id: 'typed', kind: 'ITEM', name, qty: '1', unitPrice: '0.00', vatRate: null };
    return { ...draft, kind: values.kind || draft.kind, expenseCategory: values.category || null, lines: [line], totals: null };
  }

  return {
    /** The document the save starts from: the blank one with the choice made here. */
    opened: () => draft,
    source: {
      get: () => draft,
      update: async (doc, { inbox }) => { draft = { ...draft, inbox: inbox && Object.keys(inbox).length ? inbox : null }; return draft; }
    },
    view: () => {
      const doc = typed();
      return takesCarUse(doc) ? doc : { ...doc, lines: [] };
    }
  };
}
