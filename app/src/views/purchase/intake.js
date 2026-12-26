// A file dropped into the Inbox becomes a received document waiting for
// review: the file is read (XML, QR codes, PDF text, OCR), recognised by
// the core, completed with an online eKasa receipt and the supplier's
// template, saved as a TO_PROCESS document, and the original kept on the
// device. A receipt the company issued itself (a VRP2 receipt for the cash
// payment of its own invoice) is no expense: it is written on the payment
// it confirms and kept with that invoice, and nothing enters the Inbox.
// Dependencies come in as parameters so the flow is testable.
import {
  recognizeFound, recognizeEkasaReceipt, mergeRecognitions, draftFromRecognition, findSupplierContact,
  applyTemplateRegions, uuidv7, CoreError, isOwnReceipt, paymentForReceipt, paymentsForReceipt, receiptOfInvoice, makePayment, addPayment,
  findReceiptDuplicate, parseEkasaQr, recognizeQr
} from '@we-invoice/core';
import { textInRegion } from '../../ocr/text-layout.js';
import { putFile } from './file-store.js';
import { fetchEkasaReceipt } from './ekasa.js';
import { readReceiptFile, saveReceipt } from '../money/payments/ekasa-receipt-file.js';
import { cashVoucherForPayment } from '../money/cash/payment-cash.js';
import { lookupOnIntake, compactRecognition, draftFingerprint } from './ekasa-lookup.js';
import { readyItems } from './receipt-items.js';
import { receiptPaper, sha256 } from './receipt-paper.js';

export const MAX_FILE_BYTES = 20 * 1024 * 1024;

// What was read from the files of this session, by document id: the
// pages drawn for the preview are not stored anywhere else. fileId: the file they were drawn from.
const recent = new Map();

export function recentRead(docId) {
  return recent.get(docId) || null;
}

async function defaultReader(file, options) {
  const { readInboxFile } = await import('../../ocr/read-file.js');
  return readInboxFile(file, options);
}

// Asks eKasa for an online receipt; the outcome is kept on the draft as its lookup, so a failed ask is repeated later.
async function withReceipt(recognition, transport, warnings, now) {
  const receipt = recognition.receipt;
  if (!receipt) return { recognition, data: null, lookup: null };
  if (receipt.kind !== 'ONLINE' || !transport) return { recognition, data: null, lookup: lookupOnIntake(receipt, { asked: false, now }) };
  try {
    const data = await fetchEkasaReceipt(transport, receipt.receiptId);
    return { recognition: mergeRecognitions(recognizeEkasaReceipt(data), recognition), data, lookup: lookupOnIntake(receipt, { ok: true, now }) };
  } catch (e) {
    console.warn('eKasa receipt could not be fetched', e);
    const code = e.code || 'UPSTREAM_UNAVAILABLE';
    warnings.push(code);
    return { recognition, data: null, lookup: lookupOnIntake(receipt, { error: code, now }) };
  }
}

const receiptKey = (receipt, data) => ({ receiptId: (data && data.receiptId) || (receipt && receipt.receiptId) || null, okp: (data && data.okp) || (receipt && receipt.okp) || null });

// An own receipt goes onto its payment: {receipt: {linked, candidates}}.
async function ownReceipt(file, read, data, store) {
  const receipt = await readReceiptFile(file, { transport: null, read });
  const full = { ...receipt, okp: data.okp || receipt.okp, issuedAt: data.issuedAt, seller: data.seller, totals: data.totals, checked: true };
  const documents = store.list('documents');
  const hit = paymentForReceipt(full, documents);
  if (!hit) return { doc: null, warnings: [], receipt: { linked: null, candidates: paymentsForReceipt(full, documents).length, data: full } };
  const doc = await saveReceipt(store, hit.doc.id, hit.payment.id, full);
  return { doc: null, warnings: [], receipt: { linked: { doc, paymentId: hit.payment.id }, candidates: 1, data: full } };
}

// A register receipt of an invoice already read is offered as that invoice's payment; the user agrees, or the file stays a document of its own.
async function receiptPayment(file, bytes, found, today, store) {
  const doc = store.get('documents', found.documentId);
  const fileId = uuidv7();
  const payment = makePayment(doc, { ...found.payment, date: found.payment.date || today });
  const patch = addPayment(doc, payment);
  // A document still waiting in the Inbox stays there for its review; the payment shows its status once it is confirmed.
  if (doc.status === 'TO_PROCESS') patch.status = doc.status;
  const attachment = { id: fileId, name: file.name, mime: file.type || 'application/octet-stream', size: file.size };
  await putFile(fileId, { name: file.name, type: file.type, bytes, pages: [] });
  await store.update('documents', doc.id, { ...patch, attachments: [...(doc.attachments || []), attachment] });
  // A cash payment goes into the cash book like one entered by hand.
  await cashVoucherForPayment(store, doc.id, payment.id);
  return { doc: null, warnings: [], invoicePayment: { doc: store.get('documents', doc.id), payment: found.payment } };
}

// The eKasa codes of the receipts in one file, one per receipt (a scan of several receipts on a page).
function receiptCodes(found) {
  if (!found || (found.xml || []).length) return [];
  const byReceipt = new Map();
  for (const qr of found.qr || []) {
    const r = parseEkasaQr(qr);
    const key = r && (r.receiptId || r.okp);
    if (key && !byReceipt.has(key)) byReceipt.set(key, { key, qr, receiptId: r.receiptId || null, okp: r.okp || null });
  }
  return [...byReceipt.values()];
}

// The payment codes beside the receipts: an invoice they are stapled to, a document of its own, once for the file.
function invoiceCodes(found, hash, documents) {
  const here = documents.some(d => d.inbox && d.inbox.sharedFile && !d.inbox.receiptId && !d.inbox.okp && (d.attachments || []).some(a => a.sha256 && a.sha256 === hash));
  return here ? [] : [...new Set(found.qr || [])].filter(qr => !parseEkasaQr(qr) && recognizeQr(qr)).map(qr => ({ key: qr, qr, invoice: true }));
}

// Several receipts in one file: each becomes a document of its own with the same file. The text of the page belongs to all of them, so none reads it.
async function severalReceipts(file, bytes, read, codes, deps) {
  const invoices = invoiceCodes(read.found, await sha256(bytes), deps.store.list('documents'));
  const made = [];
  for (const { qr } of [...codes, ...invoices]) {
    const one = { ...read, found: { xml: [], qr: [qr], text: '', ocrText: '' } };
    const take = (via) => intakeFile(file, { ...deps, transport: via, readFile: async () => one, offerReceiptPayment: null, single: true });
    made.push(await take(deps.transport || null).catch((e) => {
      // One receipt that cannot be stored as eKasa gave it waits with its code alone; the others go on.
      console.warn('A receipt of the file could not be stored as read; it waits', e);
      return take(null);
    }));
  }
  const first = made.find(m => m.doc) || made[0];
  return { ...first, more: made.filter(m => m !== first && m.doc) };
}

/**
 * @param {{name: string, type: string, size: number, arrayBuffer: () => Promise<ArrayBuffer>}} file
 * @param {{store: object, transport?: object, today: string, lineName?: string,
 *   readFile?: Function, onProgress?: Function, offerReceiptPayment?: (found: object, invoice: object) => Promise<boolean>,
 *   knownQr?: string|null, paper?: Function, now?: () => Date}} deps
 *   offerReceiptPayment: asked when the file is the register receipt of an invoice already in the books; true records it as that payment
 *   knownQr: the QR text the scanner already read from the picture, a frame of the video: a PDF of the eKasa answer is kept instead of it
 *   paper: makes that PDF (receiptPaper)
 * @returns {Promise<{doc: object|null, warnings: string[], duplicateOf?: string, more?: object[],
 *   receipt?: {linked: object|null, candidates: number, data: object}, invoicePayment?: {doc: object, payment: object}}>}
 *   more: the results of the other receipts of a file that holds several;
 *   receipt: the file was a receipt of the company itself (doc is null then); invoicePayment: it was the receipt of an invoice and became its payment;
 *   duplicateOf: the id of the document that already holds this eKasa receipt (nothing is stored then)
 */
export async function intakeFile(given, deps) {
  let file = given;
  const { store, transport = null, today, lineName = '', readFile = defaultReader, onProgress = () => {}, offerReceiptPayment = null } = deps;
  const { knownQr = null, now = () => new Date(), paper = receiptPaper } = deps;
  if (file.size > MAX_FILE_BYTES) throw new CoreError('INBOX_FILE_TOO_LARGE', `${file.name} has ${file.size} bytes`);
  let bytes = new Uint8Array(await file.arrayBuffer());
  const warnings = [];
  let read = await readFile({ name: file.name, type: file.type, bytes }, { onProgress, receipt: Boolean(knownQr) });
  const codes = knownQr || deps.single ? [] : receiptCodes(read.found);
  if (codes.length > 1) return severalReceipts(file, bytes, read, codes, deps);
  if (knownQr) read.found = { ...read.found, qr: [knownQr, ...((read.found && read.found.qr) || []).filter(q => q !== knownQr)] };
  const company = store.company();
  const first = recognizeFound(read.found, { company, today });
  // A receipt already in the books (the camera saw it twice, the same file dropped again) is not stored a second time.
  const before = findReceiptDuplicate(store.list('documents'), receiptKey(first.receipt, null));
  if (before) return { doc: null, duplicateOf: before.documentId, warnings };
  const checked = await withReceipt(first, transport, warnings, now());
  const own = Boolean(checked.data) && isOwnReceipt(checked.data, company);
  const after = checked.data && !own ? findReceiptDuplicate(store.list('documents'), receiptKey(null, checked.data)) : null;
  if (after) return { doc: null, duplicateOf: after.documentId, warnings };
  const pdf = knownQr && checked.data ? await paper(checked.data, { now: now() }) : null;
  if (pdf) {
    file = pdf;
    bytes = pdf.bytes;
    // The pages drawn were those of the frame; the preview draws the PDF.
    read = { ...read, pages: [], canvases: [] };
  }
  if (own) return ownReceipt(file, read, checked.data, store);
  let recognition = checked.recognition;
  const contact = findSupplierContact(store.list('contacts'), recognition.fields);
  const template = contact ? contact.purchaseTemplate || null : null;
  // The places on the page the user marked belong to one receipt of the seller: on a page with several they would read a neighbour.
  if (!deps.single && template && template.regions && read.pages && read.pages.length) {
    recognition = applyTemplateRegions(recognition, template, (region) => textInRegion(read.pages[(region.page || 1) - 1] || [], region));
  }
  const open = offerReceiptPayment ? store.list('documents').filter(d => d.status !== 'DRAFT' && d.status !== 'CANCELLED') : [];
  const found = open.length ? receiptOfInvoice(recognition, read.found.text || read.found.ocrText || '', open, company) : null;
  if (found && await offerReceiptPayment(found, open.find(d => d.id === found.documentId))) return receiptPayment(file, bytes, found, today, store);
  const fileId = uuidv7();
  // A receipt of eKasa comes with its doubtful items off, before its fingerprint is taken.
  const draft = readyItems(store, draftFromRecognition(recognition, {
    company, today, contact, template, lineName, file: { id: fileId, name: file.name, mime: file.type || 'application/octet-stream', size: file.size }
  }));
  const hash = await sha256(bytes);
  draft.attachments = draft.attachments.map(a => (a.id === fileId ? { ...a, sha256: hash } : a));
  draft.inbox.warnings = [...recognition.warnings.filter(w => typeof w === 'string').slice(0, 10), ...warnings];
  draft.inbox.recognition = compactRecognition(recognition);
  if (checked.lookup) draft.inbox.ekasaLookup = { ...checked.lookup, fingerprint: draftFingerprint(draft) };
  if (deps.single) draft.inbox.sharedFile = true;
  if (knownQr && !pdf) draft.inbox.cameraFrame = fileId;
  await putFile(fileId, { name: file.name, type: file.type, bytes, pages: read.pages || [] });
  const doc = await store.insert('documents', draft);
  recent.set(doc.id, { ...read, fileId });
  return { doc, warnings };
}
