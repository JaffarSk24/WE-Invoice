// PDF reading for the Inbox with pdf.js, loaded on the first PDF so the
// initial bundle stays small: positioned text of every page, files
// embedded in the PDF (ZUGFeRD, ISDOC, UBL attachments) and pages drawn
// on a canvas for the preview, the QR search and OCR. The legacy build
// keeps older Safari on iPhones working; eval is off for the CSP.
import { CoreError } from '@we-invoice/core';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';

// What pdf.js asks for while it draws: the decoders of scans (an office scanner packs them as CCITT, JBIG2 or JPEG 2000; without the
// decoder the page stays empty) and the standard fonts a PDF names without carrying them.
const DATA = {
  wasmUrl: import.meta.glob('../../../node_modules/pdfjs-dist/wasm/{jbig2,openjpeg,qcms_bg}.wasm', { query: '?url', import: 'default', eager: true }),
  standardFontDataUrl: import.meta.glob('../../../node_modules/pdfjs-dist/standard_fonts/*.{pfb,ttf}', { query: '?url', import: 'default', eager: true })
};

/** Where the app keeps a file pdf.js asks for, or null. */
export const pdfDataUrl = (kind, filename) => (Object.entries(DATA[kind] || {}).find(([path]) => path.endsWith(`/${filename}`)) || [])[1] || null;

class PdfData {
  async fetch({ kind, filename }) {
    const url = pdfDataUrl(kind, filename);
    if (!url) throw new Error(`No ${kind} data ${filename}`);
    const response = await fetch(new URL(url, document.baseURI));
    if (!response.ok) throw new Error(`${filename} answered ${response.status}`);
    return new Uint8Array(await response.arrayBuffer());
  }
}

let loading = null;

function pdfjs() {
  if (!loading) {
    loading = import('pdfjs-dist/legacy/build/pdf.min.mjs').then(mod => {
      mod.GlobalWorkerOptions.workerSrc = workerUrl;
      return mod;
    }).catch(e => {
      loading = null;
      throw new CoreError('PDF_READER_LOAD_FAILED', `pdf.js could not be loaded: ${e.message}`);
    });
  }
  return loading;
}

// Text items of a page as fractions of the page, top left origin.
export function itemsOf(lib, content, viewport, page) {
  return content.items.filter(i => typeof i.str === 'string' && i.str.trim()).map(i => {
    const t = lib.Util.transform(viewport.transform, i.transform);
    const height = Math.hypot(t[2], t[3]) || 1;
    const width = (i.width || 0) * viewport.scale;
    return { str: i.str, page, x: t[4] / viewport.width, y: (t[5] - height) / viewport.height, w: width / viewport.width, h: height / viewport.height };
  });
}

/**
 * Opens a PDF from its bytes, with its password when it has one.
 * @returns {Promise<{numPages: number, pageItems: (n: number) => Promise<object[]>,
 *   attachments: () => Promise<Array<{name: string, bytes: Uint8Array}>>,
 *   renderPage: (n: number, canvas: HTMLCanvasElement, width: number) => Promise<{width: number, height: number}>,
 *   destroy: () => Promise<void>}>}
 */
export async function openPdf(bytes, { password = undefined } = {}) {
  const lib = await pdfjs();
  let doc;
  const task = lib.getDocument({ data: bytes.slice(0), password, isEvalSupported: false, useSystemFonts: false, BinaryDataFactory: PdfData });
  try {
    doc = await task.promise;
  } catch (e) {
    // pdf.js: code 1 asks for a password, code 2 refuses the one given.
    const code = e && e.name === 'PasswordException' ? (password && e.code === 2 ? 'PDF_PASSWORD_WRONG' : 'PDF_PASSWORD') : 'PDF_DAMAGED';
    throw new CoreError(code, `The PDF could not be opened: ${e && e.message}`);
  }
  return {
    numPages: doc.numPages,
    async pageItems(n) {
      const page = await doc.getPage(n);
      const viewport = page.getViewport({ scale: 1 });
      return itemsOf(lib, await page.getTextContent(), viewport, n);
    },
    async attachments() {
      // pdf.js 6 lists attachments in a Map and loads each content on request;
      // older versions return an object with the content inside.
      const found = (await doc.getAttachments()) || {};
      const entries = found instanceof Map ? [...found.entries()] : Object.entries(found);
      const out = [];
      for (const [id, a] of entries) {
        const bytes = a.content || (doc.getAttachmentContent ? await doc.getAttachmentContent(id) : null);
        if (bytes) out.push({ name: a.filename || a.rawFilename || 'attachment', bytes });
      }
      return out;
    },
    async renderPage(n, canvas, width) {
      const page = await doc.getPage(n);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: width / base.width });
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      await page.render({ canvas, canvasContext: canvas.getContext('2d'), viewport }).promise;
      return { width: canvas.width, height: canvas.height };
    },
    destroy: () => task.destroy()
  };
}
