// The file kept with a receipt read by the camera: a PDF of what eKasa
// holds of it. The frame of the video only served to read the code; it
// stays while eKasa has not answered (inbox.cameraFrame names it), and when
// the PDF cannot be made.
import { uuidv7 } from '@we-invoice/core';
import { putFile, deleteFile } from './file-store.js';

/** Hex SHA-256 of the bytes of a file: the same file is known again; null where the browser has none. */
export async function sha256(bytes) {
  const subtle = globalThis.crypto && globalThis.crypto.subtle;
  if (!subtle) return null;
  const digest = new Uint8Array(await subtle.digest('SHA-256', bytes));
  return Array.from(digest, b => b.toString(16).padStart(2, '0')).join('');
}

/**
 * The PDF of an eKasa answer as a file, or null when it cannot be made.
 * @returns {Promise<{name: string, type: string, size: number, bytes: Uint8Array, arrayBuffer: () => Promise<ArrayBuffer>}|null>}
 */
export async function receiptPaper(data, { now = new Date() } = {}) {
  try {
    const { buildReceiptPdf, receiptFileName } = await import('../../pdf/ekasa-receipt.js');
    const bytes = new Uint8Array(await (await buildReceiptPdf(data, { now })).arrayBuffer());
    return { name: receiptFileName(data), type: 'application/pdf', size: bytes.length, bytes, arrayBuffer: async () => bytes.slice().buffer };
  } catch (e) {
    console.warn('The PDF of the receipt could not be made; the picture is kept', e);
    return null;
  }
}

/**
 * Stores the PDF that takes the place of the camera frame of a waiting draft.
 * @returns {Promise<{id: string, name: string, mime: string, size: number, sha256: string|null}|null>} its attachment; null when the draft has no frame or no PDF could be made
 */
export async function paperForFrame(doc, data, { now, paper = receiptPaper } = {}) {
  const frame = doc.inbox && doc.inbox.cameraFrame;
  if (!frame || !(doc.attachments || []).some(a => a.id === frame)) return null;
  const file = await paper(data, { now });
  if (!file) return null;
  const id = uuidv7();
  try {
    await putFile(id, { name: file.name, type: file.type, bytes: file.bytes, pages: [] });
    return { id, name: file.name, mime: file.type, size: file.size, sha256: await sha256(file.bytes) };
  } catch (e) {
    // No room on the device, say: the frame stays, and the answer of eKasa goes on the draft all the same.
    console.warn('The PDF of the receipt could not be stored; the picture is kept', e);
    await dropFile(id);
    return null;
  }
}

/** Drops a file nothing lists any more; a failure leaves it behind and stops nothing. */
export const dropFile = (id) => deleteFile(id).catch(e => console.warn('A file no longer needed was not deleted', e));
