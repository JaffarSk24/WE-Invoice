// A receipt as eKasa holds it, as a PDF: what is kept with a receipt read
// by the camera instead of the frame of the video. It prints the answer of
// the public receipt check only (seller, items, total, VAT, time, receipt
// id, OKP) and works nothing out, says that it is no copy of the paper, and
// carries the QR code of the receipt, so the file reads again like the
// receipt itself. A receipt is a Slovak document, so it prints in Slovak
// whatever the interface language is.
import { localDate, LOCAL_TIME_ZONE } from '@we-invoice/core';
import { getPdfEngine } from './engine.js';
import { FONT_NAME } from './doc-definition.js';
import { formatters } from './format.js';
import { safePart } from './filename.js';
import L from '../i18n/ekasa-receipt.sk.json';

const TEXT = '#1f2933';
const MUTED = '#52606d';
const RULE = '#cbd2d9';
const VAT = ['basic', 'reduced', 'reduced2'];

const printedDay = (ymd) => ymd.split('-').reverse().join('.');
const dayOf = (instant) => printedDay(localDate(new Date(instant)));
const timeOf = (instant) => new Intl.DateTimeFormat('sk-SK', { timeZone: LOCAL_TIME_ZONE, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).format(new Date(instant));
// A receipt given with its day alone comes with midnight.
const momentOf = (instant) => { const time = timeOf(instant); return time === '00:00:00' ? dayOf(instant) : `${dayOf(instant)} ${time}`; };
const isZero = (value) => !/[1-9]/.test(String(value));

const line = (hLineAt) => ({ hLineWidth: (i, node) => (hLineAt(i, node) ? 0.8 : 0), vLineWidth: () => 0, hLineColor: () => RULE, paddingLeft: () => 0, paddingTop: () => 3, paddingBottom: () => 3 });

function itemsTable(items, fmt) {
  const right = (text, extra = {}) => ({ text, alignment: 'right', noWrap: true, ...extra });
  return {
    table: {
      headerRows: 1, dontBreakRows: true, widths: ['*', 'auto', 'auto', 'auto'],
      body: [
        [{ text: L.item, style: 'th' }, right(L.qty, { style: 'th' }), right(L.vatRate, { style: 'th' }), right(L.price, { style: 'th' })],
        ...items.map(i => [{ text: i.name || '' }, right(fmt.qty(i.qty)), right(fmt.percent(i.vatRate)), right(fmt.amount(i.price))])
      ]
    },
    layout: { ...line((i, node) => i === 1 || i === node.table.body.length), paddingRight: (i, node) => (i === node.table.widths.length - 1 ? 0 : 10) },
    margin: [0, 10, 0, 0]
  };
}

/**
 * The pdfmake definition of the receipt (pure, for tests and previews).
 * @param {object} receipt EkasaReceipt of the gateway
 * @param {{now?: Date}} [options] now: when the file is made
 */
export function receiptDefinition(receipt, { now = new Date() } = {}) {
  const fmt = formatters('sk');
  const seller = receipt.seller || {};
  const vat = receipt.totals?.vat || {};
  const ids = [[L.ico, seller.ico], [L.dic, seller.dic], [L.icDph, seller.icDph]].filter(([, v]) => v);
  const facts = [
    [L.issuedAt, receipt.issuedAt ? momentOf(receipt.issuedAt) : null],
    [L.receiptId, receipt.receiptId], [L.okp, receipt.okp]
  ].filter(([, v]) => v);
  const sums = VAT.filter(key => vat[key] != null && !isZero(vat[key])).map(key => [{ text: L[key], color: MUTED }, { text: fmt.money(vat[key], 'EUR'), alignment: 'right', noWrap: true }]);
  // The gateway gives 0 for a total eKasa did not send: beside items that cost something it is no total.
  const total = receipt.totals?.total;
  const known = total != null && !(isZero(total) && (receipt.items || []).some(i => !isZero(i.price)));
  const content = [
    { text: L.title, style: 'title' },
    { text: L.source, color: MUTED, margin: [0, 0, 0, 12] },
    { text: seller.name || '', bold: true, fontSize: 11 }
  ];
  if (seller.address) content.push({ text: seller.address });
  if (ids.length) content.push({ text: ids.map(([k, v]) => `${k}: ${v}`).join('   ') });
  if ((receipt.items || []).length) content.push(itemsTable(receipt.items, fmt));
  content.push(
    {
      table: { widths: ['*', 'auto'], body: [[{ text: L.total, bold: true, fontSize: 12 }, { text: known ? fmt.money(total, 'EUR') : L.notGiven, bold: true, fontSize: 12, alignment: 'right', noWrap: true }], ...sums] },
      layout: { ...line(() => false), paddingRight: () => 0 }, margin: [0, 6, 0, 12]
    },
    {
      columns: [
        { width: '*', stack: facts.map(([k, v]) => ({ text: [{ text: `${k}\n`, color: MUTED, fontSize: 7.5 }, v], margin: [0, 0, 8, 5] })) },
        { width: 'auto', qr: receipt.receiptId, fit: 90, eccLevel: 'M' }
      ],
      unbreakable: true
    }
  );
  return {
    pageSize: 'A5', pageMargins: [36, 36, 36, 44],
    footer: (page, pages) => ({
      margin: [36, 10, 36, 0], fontSize: 7, color: MUTED,
      columns: [{ width: '*', text: `${L.madeBefore} ${dayOf(now)} ${L.madeAfter}` }, { width: 'auto', text: `${page} / ${pages}` }]
    }),
    content,
    styles: { title: { fontSize: 15, bold: true }, th: { fontSize: 7.5, color: MUTED } },
    defaultStyle: { font: FONT_NAME, fontSize: 9, color: TEXT, lineHeight: 1.2 },
    info: { title: `${L.title} ${receipt.receiptId}`, author: seller.name || '', creator: 'WE Invoice', producer: 'WE Invoice' }
  };
}

/** "Blocek_14.10.2026_Cerpacia_stanica_1A2B3C.pdf": the end of the receipt id keeps two receipts of a shop and a day apart. */
export function receiptFileName(receipt) {
  const parts = ['Blocek', receipt.issuedAt ? dayOf(receipt.issuedAt) : null, safePart(receipt.seller?.name).slice(0, 40), String(receipt.receiptId).slice(-6)];
  return `${parts.filter(Boolean).join('_')}.pdf`;
}

/** @returns {Promise<Blob>} */
export async function buildReceiptPdf(receipt, { now = new Date(), engine = null } = {}) {
  return (engine || await getPdfEngine()).render(receiptDefinition(receipt, { now }));
}
