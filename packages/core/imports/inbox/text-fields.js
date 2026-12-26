// Fields of a received invoice or receipt from its text (the text layer of
// a PDF or the result of OCR), by labels and checksums: IČO, DIČ, IČ DPH
// and IBAN count only when their check digits are right, amounts are
// cross-checked (net + VAT = total, base x rate = VAT). Everything found
// here needs the user's confirmation.
import { add, sub, abs, cmp, mul, div, round, sum } from '../../money/index.js';
import { bicFromIban } from '../../ids/index.js';
import { scanOf, findAll, labeled, toDate, toAmount, amountValue, amountsIn, lineAt, DATE_VALUE, AMOUNT } from './text-scan.js';
import { LABELS, KIND_HINTS, CURRENCIES } from './text-labels.js';
import { carItem } from './item-car.js';
import { findIds, findIbans, findSupplierName } from './text-party.js';
import { findBuyer } from './text-buyer.js';
import { emptyRecognition, setField, finish } from './result.js';
import { mentionsCashBasis } from './cash-basis.js';
import euRates from '../../legislation/eu-vat-rates.json' with { type: 'json' };

const NUMBER_VALUE = '(?:(?:c|cislo|no|nr)\\.?[ \\t]*:?[ \\t]*)?([a-z0-9][a-z0-9/.-]*\\d[a-z0-9/-]*)';
const near = (a, b, tolerance = '0.02') => cmp(abs(sub(a, b)), tolerance) <= 0;
// Whole-number rates some EU country charges: a bare number in an item row
// counts as its rate only when it is one of them.
const KNOWN_RATES = new Set(Object.values(euRates.countries).flatMap(c => c.rates).filter(r => /^\d+$/.test(r)));

function findDates(scan, result, ctx) {
  for (const name of ['issueDate', 'taxDate', 'dueDate']) {
    const hit = labeled(scan, LABELS[name], DATE_VALUE);
    const value = hit && toDate(hit.raw);
    if (value && plausibleYear(value, ctx)) {
      const generic = name === 'issueDate' && hit.label === LABELS.issueDate.length - 1;
      setField(result, name, value, ctx.source, generic ? 0.6 : 0.85);
    }
  }
  if (!result.fields.issueDate) {
    const first = findAll(scan.folded, DATE_VALUE).map(h => toDate(scan.text.slice(h.index, h.end))).find(d => d && plausibleYear(d, ctx));
    setField(result, 'issueDate', first, ctx.source, 0.4);
  }
}

function plausibleYear(date, ctx) {
  const year = Number(date.slice(0, 4));
  const now = Number(String(ctx.today || '2026-01-01').slice(0, 4));
  return year >= now - 10 && year <= now + 2;
}

function findSymbols(scan, result, ctx) {
  const specs = { vs: '(\\d{1,10})(?![\\d.,])', ks: '(\\d{4})(?![\\d.,])', ss: '(\\d{1,10})(?![\\d.,])' };
  Object.entries(specs).forEach(([name, value]) => {
    const hit = labeled(scan, LABELS[name], value);
    if (hit) setField(result, name, hit.raw, ctx.source, 0.85);
  });
  const number = labeled(scan, LABELS.number, NUMBER_VALUE);
  if (number) setField(result, 'number', number.raw.replace(/[.]$/, ''), ctx.source, number.label < LABELS.number.length - 2 ? 0.85 : 0.6);
  // A register receipt names no number of its own but its receipt id.
  const receiptId = labeled(scan, ['id dokladu'], '([a-z]-[0-9a-f]{16,})');
  if (!result.fields.number && receiptId) setField(result, 'number', receiptId.raw.toUpperCase(), ctx.source, 0.7);
  // Nothing else prints a number: the variable symbol is the reference the payer quotes, so it stands in, unsure, for the user to check.
  if (!result.fields.number && result.fields.vs) setField(result, 'number', result.fields.vs, ctx.source, 0.5);
  if (!result.fields.vs && result.fields.number && /^\d{1,10}$/.test(result.fields.number.replace(/\D/g, ''))) {
    setField(result, 'vs', result.fields.number.replace(/\D/g, ''), ctx.source, 0.5);
  }
}

function baseAndVat(amounts, rate) {
  for (let i = 0; i < amounts.length; i++) {
    if (cmp(abs(amounts[i]), '0') <= 0) continue;
    const expected = round(div(mul(amounts[i], rate), '100', 6), 2);
    const j = amounts.findIndex((a, k) => k > i && near(expected, a));
    if (j > 0) return { base: amounts[i], vat: amounts[j] };
  }
  return null;
}

// VAT breakdown rows: a rate in percent followed by base and VAT amounts
// that agree (base x rate / 100 = VAT within a cent or two).
export function findBreakdown(scan) {
  const rows = [];
  for (const hit of findAll(scan.folded, '(?:^|[^\\d.,])(\\d{1,2})(?:[.,]0{1,2})?[ \\t]*%')) {
    const rate = hit.groups[0];
    if (Number(rate) <= 0 || Number(rate) > 27) continue;
    const line = lineAt(scan.folded, hit.end - 1);
    const from = Math.max(hit.index, line.start);
    // The base may stand before or after the rate: "23 % 100,00 23,00" or "100,00 23 % 23,00".
    const amounts = amountsIn(`${scan.folded.slice(line.start, from)} ${' '.repeat(hit.end - from)} ${scan.folded.slice(hit.end, line.end)}`);
    const row = baseAndVat(amounts, rate);
    if (row && !rows.some(r => r.rate === rate && r.base === row.base)) rows.push({ category: 'S', rate, ...row });
  }
  return rows.length ? rows : splitRecap(scan);
}

// A recap whose base and VAT stand on lines of their own, as O2 prints it:
// "Základ dane 23 %  2,44 €" and "DPH 23 %  0,56 €". A base line and a VAT
// line of one rate make a row when the base times the rate gives the VAT.
function splitRecap(scan) {
  const lines = { base: new Map(), vat: new Map() };
  for (const line of scan.folded.split('\n')) {
    const m = line.match(/^\s*(zaklad dane|zaklad|suma bez dph|bez dph|dph|vat|mwst)\b[^%\d]*?(\d{1,2})(?:[.,]0{1,2})?[ \t]*%(.*)$/);
    if (!m || Number(m[2]) <= 0 || Number(m[2]) > 27) continue;
    // The first amount after the rate; a box printed beside the recap
    // ("Celková suma na úhradu: 3,00 €") may share the line.
    const amount = amountsIn(m[3])[0];
    if (!amount) continue;
    const kind = /zaklad|bez/.test(m[1]) ? 'base' : 'vat';
    if (!lines[kind].has(m[2])) lines[kind].set(m[2], amount);
  }
  const rows = [];
  for (const [rate, base] of lines.base) {
    const vat = lines.vat.get(rate);
    if (vat && near(round(div(mul(base, rate), '100', 6), 2), vat)) rows.push({ category: 'S', rate, base, vat });
  }
  return rows;
}

// The rate, base and VAT of one item row split into cells, or null. Any
// cell may look like a rate ("20,00" is an amount too): the one whose
// arithmetic holds wins.
function itemRow(cells) {
  for (let at = 1; at < cells.length; at++) {
    if (!/^\d{1,2}(?:[.,]0{1,2})?$/.test(cells[at]) || !KNOWN_RATES.has(String(parseInt(cells[at], 10)))) continue;
    const rate = String(parseInt(cells[at], 10));
    const base = amountsIn(cells.slice(0, at).join('  ')).pop();
    const after = amountsIn(cells.slice(at + 1).join('  '));
    if (!base || !after.length) continue;
    const vatOf = round(div(mul(base, rate), '100', 6), 2);
    const vat = after.find(a => near(a, vatOf)) || (after.some(a => near(a, add(base, vatOf))) ? vatOf : null);
    if (vat) return { rate, base, vat };
  }
  return null;
}

// Item rows of a table whose rate column is headed "DPH %" ("1  Sluzby
// 30,00  23  36,90"): the rate is a bare number in its own column, and the
// row counts when the amount before it times the rate gives the VAT or the
// gross amount after it. Rows of one rate are added up.
export function findItemBreakdown(scan) {
  const header = findAll(scan.folded, '^.*(?:dph|vat|mwst|sadzba|sazba)[^\\n]*%.*$')[0];
  if (!header) return [];
  const byRate = new Map();
  for (const line of scan.folded.slice(header.end).split('\n')) {
    const found = itemRow(line.split(/ {2,}/).map(c => c.trim()));
    if (!found) continue;
    const { rate, base, vat } = found;
    const row = byRate.get(rate) || { category: 'S', rate, base: '0.00', vat: '0.00' };
    byRate.set(rate, { ...row, base: round(add(row.base, base), 2), vat: round(add(row.vat, vat), 2) });
  }
  return [...byRate.values()];
}

function findAmounts(scan, result, ctx) {
  const value = amountValue();
  // "DPH 23 %: 14,72": the rate may stand between the VAT label and the amount.
  const vatValue = `(?:\\d{1,2}(?:[.,]\\d+)?[ \\t]*%[ \\t]*:?[ \\t]*)?${value}`;
  for (const name of ['total', 'net', 'vat']) {
    // "Základ dane 23 % 2,44": the rate may stand before the base too.
    const hit = labeled(scan, LABELS[name], name === 'total' ? value : vatValue);
    if (hit) setField(result, name, toAmount(hit.raw.match(new RegExp(AMOUNT))[0]), ctx.source, 0.75);
  }
  const recap = findBreakdown(scan);
  const breakdown = recap.length ? recap : findItemBreakdown(scan);
  if (breakdown.length) {
    setField(result, 'breakdown', breakdown, ctx.source, 0.8);
    const net = round(sum(breakdown.map(b => b.base)), 2);
    const vat = round(sum(breakdown.map(b => b.vat)), 2);
    // Cross-checked rows beat a value read after a label.
    setField(result, 'net', net, ctx.source, 0.9);
    setField(result, 'vat', vat, ctx.source, 0.9);
  }
  const { net, vat, total } = result.fields;
  if (net && vat && total && near(add(net, vat), total)) {
    ['net', 'vat', 'total'].forEach(k => setField(result, k, result.fields[k], ctx.source, 0.95));
  } else if (net && vat && !total) {
    setField(result, 'total', round(add(net, vat), 2), ctx.source, 0.7);
  }
  if (!result.fields.total) {
    const all = amountsIn(scan.folded).filter(a => cmp(a, '0') > 0);
    if (all.length) setField(result, 'total', all.reduce((a, b) => (cmp(a, b) >= 0 ? a : b)), ctx.source, 0.4);
  }
}

// The names in the item table of an invoice: the rows under a header such as "Označenie dodávky  Počet  Cena",
// up to the totals. They tell the kind of supply when the draft has one line per rate, not per item.
const ITEM_HEADER = /^(oznacenie|popis|polozka|nazov|nazev|predmet|description|item|bezeichnung)\b.*(spolu|cena|mnozstvo|pocet|suma|amount|qty|price|preis|menge)/;
const ITEM_END = /^(spolu|celkom|celkem|sucet|zaklad|rekapitul|total|dovolujeme|pecat|pecia|elektronick|vytlacil|poznamka|sposob|dph\b|zaokruhlenie|k uhrade)/;

export function findItemNames(scan, result, ctx) {
  const folded = scan.folded.split('\n');
  const text = scan.text.split('\n');
  const header = folded.findIndex(l => ITEM_HEADER.test(l.trim()));
  if (header < 0) return;
  const names = [];
  for (let i = header + 1; i < Math.min(text.length, header + 13); i++) {
    if (!folded[i].trim() || ITEM_END.test(folded[i].trim())) break;
    const cells = text[i].split(/ {2,}/).map(c => c.trim()).filter(Boolean);
    const name = /^\d{1,3}\.?$/.test(cells[0] || '') ? cells[1] : cells[0];
    if (name && /[A-Za-z\u00c0-\u024f]{3}/.test(name)) names.push(name.slice(0, 200));
  }
  if (names.length) setField(result, 'itemNames', names, ctx.source, 0.6);
}

// A till slip without a readable code has no item table: the row of the fuel is found by its name, so the car rule holds for a scan too.
function findFuel(scan, result, ctx) {
  if (result.fields.itemNames) return;
  const row = scan.text.split('\n').map(l => l.replace(/\s+/g, ' ').trim()).find(l => l.length <= 60 && carItem(l) === 'FUEL');
  if (row) setField(result, 'itemNames', [row], ctx.source, 0.5);
}

function findCurrency(scan, result, ctx) {
  const counts = CURRENCIES.map(c => ({ code: c.code, n: findAll(scan.folded, c.pattern).length })).sort((a, b) => b.n - a.n);
  if (counts[0].n) setField(result, 'currency', counts[0].code, ctx.source, 0.85);
  else setField(result, 'currency', (ctx.company && ctx.company.defaults?.currency) || 'EUR', ctx.source, 0.3);
}

function findKind(scan, result, ctx) {
  const hint = KIND_HINTS.find(h => findAll(scan.folded, h.pattern).length);
  setField(result, 'kind', hint ? hint.kind : 'RECEIVED_INVOICE', ctx.source, hint ? 0.8 : 0.6);
}

/**
 * Fields of an invoice or receipt from its text.
 * @param {string} text
 * @param {{company?: object, today?: string, source?: 'text'|'ocr'}} [ctx]
 *   company: the user's own company, whose identifiers and IBANs are not
 *   the supplier's; source: 'ocr' when the text comes from a picture.
 * @returns {{format: string, fields: object, sources: object, fieldConfidence: object, confidence: number,
 *   needsConfirmation: boolean, warnings: string[]}}
 */
export function extractInvoiceFields(text, ctx = {}) {
  const c = { ...ctx, source: ctx.source === 'ocr' ? 'ocr' : 'text' };
  const scan = scanOf(text);
  const result = emptyRecognition(c.source === 'ocr' ? 'OCR' : 'TEXT');
  findKind(scan, result, c);
  if (mentionsCashBasis(scan.text)) setField(result, 'supplierCashBasis', true, c.source, 0.85);
  findIds(scan, result, c);
  findIbans(scan, result, c);
  findSupplierName(scan, result, c);
  findBuyer(scan, result, c);
  findSymbols(scan, result, c);
  findDates(scan, result, c);
  findAmounts(scan, result, c);
  findItemNames(scan, result, c);
  findFuel(scan, result, c);
  findCurrency(scan, result, c);
  if (result.fields.iban && !result.fields.bic) setField(result, 'bic', bicFromIban(result.fields.iban), c.source, 0.9);
  if (c.source === 'ocr') Object.keys(result.fieldConfidence).forEach(k => { result.fieldConfidence[k] = Math.round(result.fieldConfidence[k] * 85) / 100; });
  finish(result);
  result.needsConfirmation = true;
  return result;
}
