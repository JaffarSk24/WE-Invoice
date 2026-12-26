// QR codes in pictures: the browser's BarcodeDetector where it exists,
// jsQR (loaded on first use) elsewhere. A page can carry two codes (PAY by
// square and the eKasa code), and jsQR finds one at a time, so the halves
// and quarters of the page are searched too.
import { pixelsOf } from './image.js';
import { contrastStretch, otsuThreshold, binarize, scaleNearest, rotateQuarter, toGray } from './image-filters.js';

let jsQr = null;

async function loadJsQr() {
  if (!jsQr) jsQr = import('jsqr').then(m => m.default || m);
  return jsQr;
}

// Areas searched after the whole picture: halves, then quarters.
export function searchAreas(width, height) {
  const w2 = Math.floor(width / 2);
  const h2 = Math.floor(height / 2);
  return [
    { x: 0, y: 0, w: width, h: height },
    { x: 0, y: 0, w: width, h: h2 }, { x: 0, y: h2, w: width, h: height - h2 },
    { x: 0, y: 0, w: w2, h: h2 }, { x: w2, y: 0, w: width - w2, h: h2 },
    { x: 0, y: h2, w: w2, h: height - h2 }, { x: w2, y: h2, w: width - w2, h: height - h2 }
  ];
}

async function withDetector(canvas) {
  if (typeof globalThis.BarcodeDetector === 'undefined') return null;
  try {
    const formats = await globalThis.BarcodeDetector.getSupportedFormats();
    if (!formats.includes('qr_code')) return null;
    const found = await new globalThis.BarcodeDetector({ formats: ['qr_code'] }).detect(canvas);
    return found.map(f => f.rawValue).filter(Boolean);
  } catch (e) {
    console.warn('BarcodeDetector failed, falling back to jsQR', e);
    return null;
  }
}

/**
 * The variants of a bad photo tried one after another when the plain
 * search found nothing: inverted (phone HDR turns thermal paper negative),
 * contrast stretched, Otsu binarized, rescaled, and (without a native
 * detector) the binarized picture turned. Lazily made, so the search stops
 * at the first variant that reads.
 * @param {{data: Uint8ClampedArray, width: number, height: number}} img
 * @param {{rotations?: boolean}} [options]
 */
export function* qrVariants(img, { rotations = true } = {}) {
  yield { name: 'inverted', img, inversion: 'attemptBoth' };
  const stretched = contrastStretch(img);
  yield { name: 'stretched', img: stretched, inversion: 'attemptBoth' };
  const binary = binarize(stretched, otsuThreshold(stretched));
  yield { name: 'binarized', img: binary, inversion: 'attemptBoth' };
  const side = Math.max(img.width, img.height);
  // A small code far from the lens is read better twice as large; jsQR misses large blurry modules, so a big photo is read smaller.
  if (side < 1200) yield { name: 'upscaled', img: scaleNearest(binary, 2), inversion: 'attemptBoth' };
  else if (side > 2000) yield { name: 'downscaled', img: scaleNearest(toGray(img), 1600 / side), inversion: 'attemptBoth' };
  if (rotations) for (const turns of [1, 2, 3]) yield { name: `rotated${turns * 90}`, img: rotateQuarter(binary, turns), inversion: 'dontInvert' };
}

/**
 * Codes read from the variants of a picture, stopping at the first that gives a wanted code.
 * @param {object} img  ImageData shape
 * @param {(data, width, height, options) => {data: string}|null} decode  jsQR
 * @param {{rotations?: boolean, stopWhen?: (codes: string[]) => boolean}} [options]
 */
export function decodeVariants(img, decode, { rotations = true, stopWhen = codes => codes.length > 0 } = {}) {
  const found = [];
  for (const variant of qrVariants(img, { rotations })) {
    const hit = decode(variant.img.data, variant.img.width, variant.img.height, { inversionAttempts: variant.inversion });
    if (hit && hit.data && !found.includes(hit.data)) found.push(hit.data);
    if (stopWhen(found)) break;
  }
  return found;
}

/** One QR code on a canvas by jsQR alone, without the search by parts: quick, for a live camera. */
export async function findQrCode(canvas) {
  const decode = await loadJsQr();
  const pixels = pixelsOf(canvas);
  const hit = decode(pixels.data, pixels.width, pixels.height, { inversionAttempts: 'dontInvert' });
  return (hit && hit.data) || null;
}

/**
 * Texts of the QR codes on a canvas, without duplicates.
 * @param {HTMLCanvasElement} canvas
 * @param {{variants?: boolean, stopWhen?: (codes: string[]) => boolean}} [options]
 *   variants: try the filtered variants when the plain search found nothing wanted;
 *   stopWhen: what counts as found (default any code; the receipt scanner asks for an eKasa code)
 */
export async function findQrCodes(canvas, { variants = true, stopWhen = codes => codes.length > 0 } = {}) {
  const native = await withDetector(canvas);
  if (native && native.length && stopWhen(native)) return [...new Set(native)];
  const decode = await loadJsQr();
  const found = new Set(native || []);
  for (const area of searchAreas(canvas.width, canvas.height)) {
    const pixels = pixelsOf(canvas, area);
    const hit = decode(pixels.data, pixels.width, pixels.height, { inversionAttempts: 'dontInvert' });
    if (hit && hit.data) found.add(hit.data);
  }
  if (!variants || stopWhen([...found])) return [...found];
  const rotations = typeof globalThis.BarcodeDetector === 'undefined';
  const more = decodeVariants(pixelsOf(canvas), decode, { rotations, stopWhen: codes => stopWhen([...found, ...codes]) });
  return [...new Set([...found, ...more])];
}
