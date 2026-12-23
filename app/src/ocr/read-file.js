// Reads one Inbox file into what the core recognition needs
// (recognizeFound): XML texts, QR codes, the PDF text layer and OCR text,
// plus the positioned text of each page for "Vybrať". The order follows
// 03-features.md § 3.11: embedded XML and QR first, the text layer next,
// OCR only for scans and photos without text.
import { detectInboxFile, CoreError, parseEkasaQr, receiptFromText } from '@we-invoice/core';
import { itemsToText } from './text-layout.js';

const MAX_PAGES = 3;
const RENDER_WIDTH = 1700;
const MIN_TEXT = 20;

const utf8 = (bytes) => new TextDecoder('utf-8').decode(bytes);
const looksXml = (name, bytes) => /\.(xml|isdoc)$/i.test(name) || /^\s*</.test(utf8(bytes.slice(0, 64)).replace(/^\ufeff/, ''));

async function ocrPages(canvases, onProgress) {
  const { recognizeCanvas } = await import('./engine.js');
  const texts = [];
  const pages = [];
  let confidence = 0;
  for (let i = 0; i < canvases.length; i++) {
    const result = await recognizeCanvas(canvases[i], (p) => onProgress('ocr', (i + p) / canvases.length));
    texts.push(result.text);
    pages.push(result.words.map(w => ({ ...w, page: i + 1 })));
    confidence += (result.confidence || 0) / canvases.length;
  }
  return { text: texts.join('\n'), pages, confidence };
}

// The canvas turned by a quarter, clockwise (turns 1) or back (turns 3).
function turned(canvas, turns) {
  const out = document.createElement('canvas');
  out.width = canvas.height;
  out.height = canvas.width;
  const ctx = out.getContext('2d');
  ctx.translate(out.width / 2, out.height / 2);
  ctx.rotate((turns * Math.PI) / 2);
  ctx.drawImage(canvas, -canvas.width / 2, -canvas.height / 2);
  return out;
}

// Below this mean word confidence a receipt with nothing found is read again turned sideways.
const SIDEWAYS_BELOW = 0.55;

// Tesseract here ships no orientation data: a receipt photographed sideways is read turned both ways, and the surest reading wins.
async function sidewaysOcr(canvas, first, onProgress) {
  let best = { read: first, canvas };
  for (const turns of [1, 3]) {
    const c = turned(canvas, turns);
    const read = await ocrPages([c], onProgress);
    if (read.confidence > best.read.confidence) best = { read, canvas: c };
  }
  return best;
}

async function readPdf(bytes, { onProgress, ocr }) {
  const { openPdf } = await import('./pdf.js');
  const { findQrCodes } = await import('./qr.js');
  const pdf = await openPdf(bytes);
  try {
    const found = { xml: [], qr: [], text: '', ocrText: '' };
    for (const a of await pdf.attachments()) if (looksXml(a.name, a.bytes)) found.xml.push(utf8(a.bytes));
    const count = Math.min(pdf.numPages, MAX_PAGES);
    let pages = [];
    const canvases = [];
    for (let n = 1; n <= count; n++) {
      onProgress('reading', n / count);
      pages.push(await pdf.pageItems(n));
      const canvas = document.createElement('canvas');
      await pdf.renderPage(n, canvas, RENDER_WIDTH);
      canvases.push(canvas);
      found.qr.push(...await findQrCodes(canvas));
    }
    found.text = pages.map(itemsToText).join('\n');
    if (found.text.trim().length < MIN_TEXT && !found.xml.length && ocr) {
      const read = await ocrPages(canvases, onProgress);
      found.ocrText = read.text;
      pages = read.pages;
    }
    return { kind: 'PDF', found, pages, canvases };
  } finally {
    await pdf.destroy();
  }
}

async function readImage(blob, { onProgress, ocr, receipt }) {
  const { imageToCanvas } = await import('./image.js');
  const { findQrCodes } = await import('./qr.js');
  onProgress('reading', 0.5);
  let canvas = await imageToCanvas(blob);
  const isEkasa = codes => codes.some(c => parseEkasaQr(c));
  // A receipt keeps looking past a PAY by square code until it has the eKasa one.
  const found = { xml: [], qr: await findQrCodes(canvas, receipt ? { stopWhen: isEkasa } : {}), text: '', ocrText: '' };
  let pages = [[]];
  if (ocr) {
    let read = await ocrPages([canvas], onProgress);
    if (receipt && !isEkasa(found.qr) && !receiptFromText(read.text) && read.confidence < SIDEWAYS_BELOW) {
      const best = await sidewaysOcr(canvas, read, onProgress);
      read = best.read;
      canvas = best.canvas;
    }
    found.ocrText = read.text;
    pages = read.pages;
  }
  return { kind: 'IMAGE', found, pages, canvases: [canvas] };
}

/**
 * @param {{name: string, type: string, bytes: Uint8Array}} file
 * @param {{onProgress?: (stage: string, fraction: number) => void, ocr?: boolean, receipt?: boolean}} [options]
 *   ocr: false skips OCR (a picture with an eKasa QR code needs none);
 *   receipt: the file is a receipt (the scanner): the QR search wants the eKasa code, and a sideways photo is read turned
 * @returns {Promise<{kind: string, found: object, pages: object[][], canvases: HTMLCanvasElement[]}>}
 */
export async function readInboxFile(file, { onProgress = () => {}, ocr = true, receipt = false } = {}) {
  const kind = detectInboxFile({ name: file.name, mime: file.type, head: file.bytes.slice(0, 8) });
  if (kind === 'XML') return { kind, found: { xml: [utf8(file.bytes)], qr: [], text: '', ocrText: '' }, pages: [], canvases: [] };
  if (kind === 'PDF') return readPdf(file.bytes, { onProgress, ocr });
  if (kind === 'IMAGE') return readImage(new Blob([file.bytes], { type: file.type || 'image/*' }), { onProgress, ocr, receipt });
  throw new CoreError('INBOX_FORMAT_UNKNOWN', `Unsupported file ${file.name} (${file.type})`);
}
