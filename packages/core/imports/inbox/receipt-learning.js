// What the company's own purchases tell about the items of a new receipt:
// the user's decisions on items of earlier receipts, the names and words of
// purchases and cash expenses that were counted, and those left out or put
// into a category that lowers no tax. Read from the stored documents each
// time, nothing of it is stored; a removed or cancelled document tells
// nothing. The user's decisions stand on the receipts themselves
// (inbox.items), so a corrected receipt corrects what was learned.
import { builtInClass, itemKey, tellingWords } from './item-class.js';

const PURCHASES = new Set(['RECEIVED_INVOICE', 'EXPENSE_RECEIPT']);
const UNSETTLED = new Set(['TO_PROCESS', 'DRAFT', 'CANCELLED']);
const NO_TAX_CATEGORIES = new Set(['REPRESENTATION', 'PRIVATE', 'FINES']);
const live = (r) => r && !r.deleted;
const isItem = (l) => l && (!l.kind || l.kind === 'ITEM');
const add = (map, key, value) => { if (!map.has(key)) map.set(key, new Set()); map.get(key).add(value); };

// The user's decisions on the items of the confirmed receipts, the last two of each name, newest first.
// An item that stands on one receipt both counted and left out was not decided for the company.
function itemDecisions(documents) {
  const found = new Map();
  for (const doc of documents) {
    const items = doc.inbox?.items;
    if (!items?.confirmedAt) continue;
    const perName = new Map();
    for (const row of items.rows || []) {
      const key = itemKey(row.name);
      if (key) perName.set(key, (perName.get(key) ?? true) && Boolean(row.on));
    }
    for (const [key, on] of perName) found.set(key, [...(found.get(key) || []), { on, at: String(items.confirmedAt), id: String(doc.id) }]);
  }
  const newest = (a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : a.id < b.id ? 1 : -1);
  return new Map([...found].map(([key, list]) => [key, list.sort(newest).slice(0, 2).map(d => d.on)]));
}

// A cash expense in a category of a tax cost: its texts name goods and services. Wages and insurance name none.
const paidCategory = (doc) => (doc.lines || []).some(l => /^EXPENSE_TAX_(?!WAGES|INSURANCE)/.test(l.accountingCategory || ''));

/**
 * @param {{documents?: object[]}} records  the stored documents of the company
 * @returns {{decisions: Map<string, boolean[]>, names: Set<string>, leftNames: Set<string>, words: Set<string>,
 *   countedWords: Set<string>, leftWords: Set<string>}} for itemClass and withReceiptItems
 */
export function learnFromPurchases({ documents = [] } = {}) {
  const settled = (documents || []).filter(d => live(d) && !UNSETTLED.has(d.status));
  const names = new Set();
  const leftNames = new Set();
  const sources = new Map();
  const leftWords = new Set();
  const take = (text, source, without, counted) => tellingWords(text, without).forEach(w => (counted ? add(sources, w, source) : leftWords.add(w)));

  for (const doc of settled) {
    const without = [doc.seller?.name, doc.buyer?.name].filter(Boolean);
    if (PURCHASES.has(doc.kind)) {
      const spent = NO_TAX_CATEGORIES.has(doc.expenseCategory);
      const read = (line, counted) => {
        const key = itemKey(line.name);
        if (!key) return;
        (counted ? names : leftNames).add(key);
        // Refreshments or a deposit the user counted teach no word: the rest of such a name is a brand or a taste.
        const own = builtInClass(line.name);
        if (!counted || own.sure || own.reason === 'UNKNOWN') take(line.name, doc.id, without, counted);
      };
      (doc.lines || []).filter(isItem).forEach(l => read(l, !spent && l.accountingCategory !== 'EXPENSE_NONTAX'));
      (doc.inbox?.items?.left || []).forEach(l => read(l, false));
    } else if (doc.kind === 'CASH_OUT' && !doc.paysDocId && paidCategory(doc)) {
      [doc.note, ...(doc.lines || []).map(l => l.name)].forEach(text => take(text, doc.id, without, true));
    }
  }
  const words = new Set([...sources].filter(([w, from]) => from.size >= 2 && !leftWords.has(w)).map(([w]) => w));
  // A name counted once is known unless it was only ever left out.
  names.forEach(n => leftNames.delete(n));
  return { decisions: itemDecisions(settled), names, leftNames, words, countedWords: new Set(sources.keys()), leftWords };
}
