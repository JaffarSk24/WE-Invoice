// The ECB rate of a self-billed invoice in another currency than the euro:
// it is a sale, and the registration threshold, the reports and the VAT
// records count a sale in euros by its rate, as the sales editor stores it
// (editor/fx.js). The rate of the day of the tax point is fetched when the
// invoice is saved; a rate already kept for the same currency and day stays.
import { SELF_BILLED } from './review-values.js';

const given = (v) => (v === null || v === undefined || String(v).trim() === '' ? null : String(v).trim());

/**
 * The form values with the rate of a self-billed invoice in another currency; other values unchanged.
 * @param {object} doc the stored document
 * @param {object} values the form values
 * @param {(currency: string, date: string) => Promise<{rate: string, date: string}>} fetchRate
 */
export async function withSelfBilledRate(doc, values, fetchRate) {
  if (values.kind !== SELF_BILLED || !values.currency || values.currency === 'EUR') return values;
  const day = given(values.taxDate) || given(values.issueDate);
  if (doc.fxRate && doc.currency === values.currency && doc.fxRateDate && doc.fxRateDate <= day && (doc.taxDate || doc.issueDate) === day) {
    return { ...values, fxRate: doc.fxRate, fxRateDate: doc.fxRateDate, fxSource: doc.fxSource || 'ECB' };
  }
  const found = await fetchRate(values.currency, day);
  return { ...values, fxRate: found.rate, fxRateDate: found.date, fxSource: 'ECB' };
}
