// A receipt the company issued in VRP2, brought back as the PDF (or a
// picture) VRP2 prints. The file is read like an Inbox file (QR codes,
// text, OCR); the receipt ID and OKP come from it, the amount, time and
// seller from the public receipt check through the gateway. Writing it on
// a payment also keeps the file as an attachment of the document, so the
// receipt is archived next to its invoice. No call to VRP2 itself: the law
// forbids other client environments (ekasa-manual.js in the core).
import { receiptIdentity, withEkasaReceipt, CoreError } from '@we-invoice/core';
import { fetchEkasaReceipt } from '../../purchase/ekasa.js';
import { addAttachments } from '../../editor/attachments.js';

async function defaultReader(file, options) {
  const { readInboxFile } = await import('../../../ocr/read-file.js');
  return readInboxFile(file, options);
}

/**
 * The receipt in a file: {receiptId, okp, issuedAt, seller, totals, checked, file}.
 * checked: the receipt check answered (the amount and time are known).
 * Throws EKASA_RECEIPT_UNREADABLE when the file has no receipt ID.
 */
export async function readReceiptFile(file, { transport = null, readFile = defaultReader, read = null } = {}) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const content = read || await readFile({ name: file.name, type: file.type, bytes }, {});
  const found = content.found || {};
  const identity = receiptIdentity({ qr: found.qr || [], text: [found.text, found.ocrText].filter(Boolean).join('\n') });
  if (!identity) throw new CoreError('EKASA_RECEIPT_UNREADABLE', `${file.name} has no eKasa receipt id`);
  let details = null;
  if (transport) {
    try {
      details = await fetchEkasaReceipt(transport, identity.receiptId);
    } catch (e) {
      console.warn('The receipt check did not answer; the receipt is read from the file only', e.code || e.name);
    }
  }
  return {
    receiptId: identity.receiptId,
    okp: (details && details.okp) || identity.okp,
    issuedAt: details ? details.issuedAt : null,
    seller: details ? details.seller : null,
    totals: details ? details.totals : null,
    checked: Boolean(details),
    file: { name: file.name, type: file.type || 'application/pdf', size: bytes.length, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) }
  };
}

/** Writes the receipt on the payment and keeps its file with the document (once). */
export async function saveReceipt(store, docId, paymentId, receipt, deps = {}) {
  const doc = store.get('documents', docId);
  const next = withEkasaReceipt(doc, paymentId, receipt);
  await store.update('documents', docId, { payments: next.payments });
  const already = (doc.attachments || []).some(a => a.name === receipt.file?.name && a.size === receipt.file?.size);
  if (receipt.file && !already) await addAttachments(store, docId, [receipt.file], deps);
  return store.get('documents', docId);
}
