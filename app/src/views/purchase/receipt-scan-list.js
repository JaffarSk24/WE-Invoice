// The list under the camera of the receipt scanner: one line per receipt,
// the newest on top, from "reading" to what came out of it (the seller, the
// day and the total, or that it waits for eKasa, is known or was not read).
// The camera goes on meanwhile, so the user sees each receipt arrive.
import { h } from '../../ui/dom.js';
import { t } from '../../i18n/index.js';
import { formatDate } from '../../components/dates.js';
import { formatAmount } from '../../components/decimal.js';

/** @typedef {'reading'|'read'|'waiting'|'known'|'failed'|'payment'|'own'} ScanState */

// What a receipt read is known by: the seller, the day, the total. A receipt eKasa has not answered yet has only some of them.
function summary(doc) {
  if (!doc) return '';
  const gross = doc.totals && doc.totals.gross;
  return [
    doc.seller && doc.seller.name,
    doc.issueDate && formatDate(doc.issueDate),
    gross != null && Number(gross) !== 0 && formatAmount(gross, doc.currency || 'EUR')
  ].filter(Boolean).join(' · ');
}

/** @returns {{el: HTMLElement, add: () => {set: (state: ScanState, doc?: object|null) => void}}} */
export function createScanList() {
  const el = h('ul', { class: 'scan-list', 'aria-label': t('receipts.scan.list'), hidden: true });
  const add = () => {
    const text = h('span', { class: 'scan-list-text' });
    const state = h('span', { class: 'scan-list-state' });
    const item = h('li', {}, text, state);
    const set = (name, doc = null) => {
      const shown = name === 'read' && doc?.inbox?.ekasaLookup?.state === 'PENDING' ? 'waiting' : name;
      item.dataset.state = shown;
      text.textContent = summary(doc);
      state.textContent = t(`receipts.scan.state.${shown}`);
    };
    set('reading');
    el.prepend(item);
    el.hidden = false;
    return { set };
  };
  return { el, add };
}
