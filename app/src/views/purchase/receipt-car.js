// The car of a receipt with fuel or another cost of a vehicle: how the company
// uses it decides the VAT deducted and the part that is no tax cost
// (packages/core/tax/car-use.js). Asked in the review of the first such
// receipt, remembered for the company when the user says so, and open to a
// choice of its own on any receipt. A change of the company's answer is put on
// every purchase still waiting; a processed one stays as it is.
import {
  carItem, carItemOf, carLines, carUseOf, carCostShare, carUseAsk, takesCarUse, withCarUse, setCarUse, carCostParts, plainCarCostParts,
  vatRecords, taxPeriodOf, taxPeriodKind, add, mul, abs, round, CAR_COST_SHARE_DEFAULT, CAR_COST_SHARE_FLAT
} from '@we-invoice/core';
import { h, icon } from '../../ui/dom.js';
import { t } from '../../i18n/index.js';
import { showToast, showError } from '../../ui/toast.js';
import { textField, selectField, checkboxField, radioGroup } from '../../components/fields.js';
import { formatAmount } from '../../components/decimal.js';
import { saveCompanyPatch } from '../settings/company-section-store.js';
import { ledgerMode, BOOKKEEPING_MODES } from '../ledger/state.js';

export const CAR_ASK = 'RECEIPT_CAR_ASK';
const KINDS = ['SHARED', 'BUSINESS_RECORDS', 'NOT_PASSENGER', 'ASK'];

/** Whether the answer changes anything for the company: it deducts VAT, or its cash books are kept here. */
export const carMatters = (company) => Boolean(company) && (company.vatMode === 'PAYER' || BOOKKEEPING_MODES.includes(ledgerMode(company)));
/** Whether a purchase waits for the answer of the user. */
export const asksCar = (doc, company) => carMatters(company) && carUseAsk(doc, company);

// The answer of a setting: "ask each time" is none.
const answerOf = (value) => { const use = carUseOf(value); return use && use.kind !== 'ASK' ? use : null; };

/**
 * The kinds of use as radio cards and the share of the cost of a shared car.
 * @param {{value?: object|null, payer: boolean, name: string, onChange?: () => void}} options
 * @returns {{el: HTMLElement, value: () => {kind: string, costShare?: string}|null}} null while no kind is chosen
 */
export function carUseControl({ value = null, payer, name, onChange = () => {} }) {
  const hint = (kind) => t(`receipts.car.kindHint.${kind}${kind === 'SHARED' && !payer ? '.nonPayer' : ''}`);
  const kinds = radioGroup({ label: t('receipts.car.kindLabel'), name, value: value?.kind ?? null, options: KINDS.map(k => ({ value: k, label: t(`receipts.car.kind.${k}`), hint: hint(k) })) });
  const current = value?.costShare || CAR_COST_SHARE_DEFAULT;
  const flat = [CAR_COST_SHARE_DEFAULT, CAR_COST_SHARE_FLAT];
  const share = selectField({
    label: t('receipts.car.share'), value: flat.includes(current) ? current : 'OWN',
    options: [...flat.map(v => ({ value: v, label: t(`receipts.car.share.${v}`) })), { value: 'OWN', label: t('receipts.car.share.own') }]
  });
  share.input.dataset.car = 'share';
  const own = textField({ label: t('receipts.car.ownShare'), value: flat.includes(current) ? '' : current, attrs: { inputmode: 'decimal', class: 'num', 'data-car': 'own' } });
  const show = () => {
    const shared = kinds.value() === 'SHARED';
    share.el.hidden = !shared;
    own.el.hidden = !shared || share.input.value !== 'OWN';
  };
  const el = h('div', { class: 'receipt-car-choice' }, kinds.el, share.el, own.el);
  el.addEventListener('change', () => { show(); onChange(); });
  show();
  return {
    el,
    value() {
      const kind = kinds.value();
      if (!kind) return null;
      if (kind !== 'SHARED') return { kind };
      return { kind, costShare: share.input.value === 'OWN' ? carCostShare(own.value()) ?? 'invalid' : share.input.value };
    }
  };
}

/** The inbox part of a document without the reason of an earlier try. */
export const withoutAsk = (inbox) => (inbox?.warnings?.includes(CAR_ASK) ? { ...inbox, warnings: inbox.warnings.filter(w => w !== CAR_ASK) } : inbox);

// The lines and the choice of a waiting purchase as they stand now; the reason of an earlier try goes once nothing is left to ask.
async function storeCar(store, before, next, source = null) {
  const inbox = asksCar(next, store.company()) ? next.inbox : withoutAsk(next.inbox);
  if (next === before && inbox === before.inbox) return before;
  if (source) return source.update(before, { inbox });
  return store.update('documents', before.id, { lines: next.lines, ...(inbox ? { inbox } : {}) });
}

/** Puts the company's answer on every purchase still waiting. */
export async function applyCarUseToWaiting(store) {
  for (const doc of store.list('documents')) {
    if (doc.deleted || doc.status !== 'TO_PROCESS') continue;
    await storeCar(store, doc, withCarUse(doc, store.company()));
  }
}

// The VAT the return deducts on the purchase, by the records of the VAT return themselves; plain: a Slovak purchase, whose price has the tax in it.
function deductedVat(doc, company) {
  const counted = { ...doc, status: 'PROCESSED' };
  const period = doc.vatDeductionPeriod || taxPeriodOf(doc.taxDate || doc.issueDate, taxPeriodKind(company));
  const { entries } = vatRecords([counted], period, { ...company, cashBasis: false });
  const own = entries.filter(e => e.docId === doc.id);
  return { deducted: round(own.reduce((all, e) => add(all, e.deductible), '0.00'), 2), plain: own.every(e => e.treatment === 'DOMESTIC') };
}

/**
 * The VAT deducted on the whole purchase and its part that is no tax cost,
 * by the amounts of the VAT return and of the cash journal
 * (packages/core/tax/car-cost.js), so the screen never says another cent.
 * @returns {{deducted: string|null, notCost: string|null}} deducted null for a company that pays no VAT; notCost null for a purchase from abroad; both below zero on a credit note
 */
export function carFigures(doc, company) {
  const amount = doc.kind === 'RECEIVED_CREDIT_NOTE' ? round(mul(abs(doc.totals.gross), '-1'), 2) : doc.totals.gross;
  if (company.vatMode !== 'PAYER') return { deducted: null, notCost: plainCarCostParts(doc, amount)?.notCost ?? '0.00' };
  const { deducted, plain } = deductedVat(doc, company);
  if (!plain) return { deducted, notCost: null };
  return { deducted, notCost: carCostParts(doc, { amount, deductibleVat: deducted })?.notCost ?? '0.00' };
}

const carNamed = (doc) => (doc.lines || []).some(l => carItemOf(doc, l)) || (doc.inbox?.items?.rows || []).some(r => carItem(r.name));

/**
 * The car block of the review of a waiting purchase, hidden while no item of
 * a car is counted; null for a receipt whose items name none and for a company the answer changes nothing for.
 * @param {{writable: boolean, view?: (doc: object) => object, source?: object}} options
 *   source: where a purchase that is not stored yet is kept (manual-car.js); view: the document with what the form holds and the store does not (the expense category tells a car on a purchase read without its items)
 * @returns {{el: HTMLElement, refresh: () => void, pending: () => boolean, apply: () => Promise<boolean>}|null}
 */
export function receiptCarPanel(store, doc, { writable, view = (d) => d, source: draft = null }) {
  if (!carMatters(store.company())) return null;
  if (!draft && (!takesCarUse(doc) || (doc.inbox?.sources?.lines === 'ekasa' && !carNamed(doc)))) return null;
  const current = () => (draft ? draft.get() : store.get('documents', doc.id) || doc);
  const company = () => store.company();
  const answered = () => carUseOf(current().inbox?.carUse) || answerOf(company().carUse);
  const setting = carUseOf(company().carUse);
  const payer = company().vatMode === 'PAYER';
  const control = carUseControl({ value: answered(), payer, name: `car-use-${doc.id || 'new'}` });
  const remember = checkboxField({ label: t('receipts.car.remember'), checked: !setting });
  remember.input.dataset.car = 'remember';
  const items = h('p', { class: 'muted small', dataset: { car: 'items' } });
  const ask = h('p', { class: 'review-notice', role: 'note', dataset: { car: 'ask' } }, icon('info'), t('receipts.car.ask'));
  const source = h('p', { class: 'muted small', dataset: { car: 'source' } });
  const deducted = h('div', { dataset: { car: 'deducted' } });
  const notCost = h('div', { dataset: { car: 'not-cost' } });

  function refresh() {
    const now = withCarUse(view(current()), company());
    const lines = takesCarUse(now) ? carLines(now) : [];
    el.hidden = !lines.length;
    items.textContent = t('receipts.car.items', { items: lines.map(l => l.name).join(', ') });
    const asking = carUseAsk(now, company());
    ask.hidden = !asking;
    const use = answered();
    source.hidden = !use;
    source.textContent = use ? t(now.inbox?.carUse ? 'receipts.car.ownChoice' : 'receipts.car.fromSetting') : '';
    const figures = asking || !lines.length || !now.totals ? null : carFigures(now, company());
    const money = (value) => formatAmount(value, now.currency || 'EUR');
    deducted.hidden = !figures?.deducted;
    deducted.textContent = figures?.deducted ? t('receipts.car.deducted', { amount: money(figures.deducted) }) : '';
    notCost.hidden = !figures?.notCost;
    notCost.textContent = figures?.notCost ? t('receipts.car.notCost', { amount: money(figures.notCost) }) : '';
  }

  function pending() {
    const chosen = control.value();
    if (!chosen || el.hidden) return false;
    const use = answered();
    return !use || use.kind !== chosen.kind || (use.costShare || null) !== (chosen.costShare || null);
  }

  // Stores the choice; false when there is none or it was refused.
  async function apply() {
    const chosen = control.value();
    const use = carUseOf(chosen);
    if (!use) { showToast(t(chosen ? 'receipts.car.badShare' : 'receipts.car.chooseFirst'), { type: 'error' }); return false; }
    // "Ask each time" is an answer of the company only: the receipt itself is still to be chosen.
    const forCompany = remember.value() || use.kind === 'ASK';
    try {
      if (forCompany && !(await saveCompanyPatch({ carUse: use }, { store }))) return false;
      const before = current();
      if (before.status !== 'TO_PROCESS') return false;
      const next = withCarUse(setCarUse(before, forCompany ? null : use), company());
      await storeCar(store, before, next, draft);
      if (forCompany) await applyCarUseToWaiting(store);
      if (forCompany) showToast(t('receipts.car.remembered'), { type: 'success' });
      refresh();
      return true;
    } catch (e) {
      showError(e, 'errors.PURCHASE_SAVE_FAILED');
      return false;
    }
  }

  const button = h('button', { type: 'button', class: 'btn btn-sm', dataset: { action: 'apply-car' }, disabled: !writable, onclick: apply }, icon('check'), t('receipts.car.apply'));
  const el = h('section', { class: 'card receipt-car', dataset: { block: 'car' } },
    h('h3', {}, t('receipts.car.title')), items, ask, control.el, remember.el, button, source,
    h('div', { class: 'receipt-item-sums' }, deducted, notCost));
  refresh();
  return { el, refresh, pending, apply };
}
