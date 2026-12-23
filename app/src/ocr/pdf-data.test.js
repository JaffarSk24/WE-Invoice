// The decoders pdf.js loads by name while it draws a scan: without them a page packed as CCITT, JBIG2 or JPEG 2000 (an office
// scanner) stays empty, and with it the preview, the QR codes and OCR. The names are read from the installed pdf.js.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { pdfDataUrl } from './pdf.js';

const worker = readFileSync(new URL('../../../node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs', import.meta.url), 'utf8');

describe('the data of pdf.js', () => {
  it('has every image decoder the installed pdf.js names', () => {
    const names = [...worker.matchAll(/_filename = "([^"]+\.wasm)"/g)].map(m => m[1]);
    expect(names).toEqual(expect.arrayContaining(['jbig2.wasm', 'openjpeg.wasm']));
    for (const name of names) expect(pdfDataUrl('wasmUrl', name), name).toBeTruthy();
  });

  it('has the standard fonts, and nothing it does not know', () => {
    for (const name of ['LiberationSans-Regular.ttf', 'FoxitSymbol.pfb']) expect(pdfDataUrl('standardFontDataUrl', name), name).toBeTruthy();
    expect(pdfDataUrl('cMapUrl', 'Adobe-Japan1-0.bcmap')).toBeNull();
  });
});
