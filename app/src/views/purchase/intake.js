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
  applyTemplateRegions, uuidv7, CoreError, isOwnReceipt, paymentForReceipt, paymentsForReceipt
} from '@we-invoice/core';
import { textInRegion } from '../../ocr/text-layout.js';
import { putFile } from './file-store.js';
import { fetchEkasaReceipt } from './ekasa.js';
import { readReceiptFile, saveReceipt } from '../money/payments/ekasa-receipt-file.js';

export const MAX_FILE_BYTES = 20 * 1024 * 1024;

// What was read from the files of this session, by document id: the
// pages drawn for the preview are not stored anywhere else.
const recent = new Map();

export function recentRead(docId) {
  return recent.get(docId) || null;
}

async function defaultReader(file, options) {
  const { readInboxFile } = await import('../../ocr/read-file.js');
  return readInboxFile(file, options);
}

async function withReceipt(recognition, transport, warnings) {
  const receipt = recognition.receipt;
  if (!receipt || receipt.kind !== 'ONLINE' || !transport) return { recognition, data: null };
  try {
    const data = await fetchEkasaReceipt(transport, receipt.receiptId);
    return { recognition: mergeRecognitions(recognizeEkasaReceipt(data), recognition), data };
  } catch (e) {
    console.warn('eKasa receipt could not be fetched', e);
    warnings.push(e.code || 'UPSTREAM_UNAVAILABLE');
    return { recognition, data: null };
  }
}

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

/**
 * @param {{name: string, type: string, size: number, arrayBuffer: () => Promise<ArrayBuffer>}} file
 * @param {{store: object, transport?: object, today: string, lineName?: string,
 *   readFile?: Function, onProgress?: Function}} deps
 * @returns {Promise<{doc: object|null, warnings: string[], receipt?: {linked: object|null, candidates: number, data: object}}>}
 *   receipt: the file was a receipt of the company itself (doc is null then)
 */
export async function intakeFile(file, deps) {
  const { store, transport = null, today, lineName = '', readFile = defaultReader, onProgress = () => {} } = deps;
  if (file.size > MAX_FILE_BYTES) throw new CoreError('INBOX_FILE_TOO_LARGE', `${file.name} has ${file.size} bytes`);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const read = await readFile({ name: file.name, type: file.type, bytes }, { onProgress });
  const company = store.company();
  const warnings = [];
  const checked = await withReceipt(recognizeFound(read.found, { company, today }), transport, warnings);
  if (checked.data && isOwnReceipt(checked.data, company)) return ownReceipt(file, read, checked.data, store);
  let recognition = checked.recognition;
  const contact = findSupplierContact(store.list('contacts'), recognition.fields);
  const template = contact ? contact.purchaseTemplate || null : null;
  if (template && template.regions && read.pages && read.pages.length) {
    recognition = applyTemplateRegions(recognition, template, (region) => textInRegion(read.pages[(region.page || 1) - 1] || [], region));
  }
  const fileId = uuidv7();
  const draft = draftFromRecognition(recognition, {
    company, today, contact, template, lineName, file: { id: fileId, name: file.name, mime: file.type || 'application/octet-stream', size: file.size }
  });
  draft.inbox.warnings = [...recognition.warnings.filter(w => typeof w === 'string').slice(0, 10), ...warnings];
  await putFile(fileId, { name: file.name, type: file.type, bytes, pages: read.pages || [] });
  const doc = await store.insert('documents', draft);
  recent.set(doc.id, read);
  return { doc, warnings };
}
