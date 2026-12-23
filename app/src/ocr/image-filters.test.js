// Filters for bad receipt photos and the order the QR search tries them in.
import { describe, it, expect } from 'vitest';
import { toGray, contrastStretch, otsuThreshold, binarize, scaleNearest, rotateQuarter } from './image-filters.js';
import { decodeVariants } from './qr.js';

// A picture from grey values, row by row.
function picture(rows) {
  const height = rows.length;
  const width = rows[0].length;
  const data = new Uint8ClampedArray(width * height * 4);
  rows.flat().forEach((v, i) => { data.set([v, v, v, 255], i * 4); });
  return { data, width, height };
}
const grey = (img) => Array.from({ length: img.width * img.height }, (_, i) => img.data[i * 4]);

describe('image filters', () => {
  it('turns colour into grey', () => {
    const img = { data: new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 255, 255]), width: 2, height: 1 };
    expect(grey(toGray(img))).toEqual([76, 29]);
  });

  it('spreads a faded gradient over 0..255', () => {
    const faded = picture([Array.from({ length: 101 }, (_, i) => 100 + i)]);
    const out = grey(contrastStretch(faded, 0, 1));
    expect(Math.min(...out)).toBe(0);
    expect(Math.max(...out)).toBe(255);
  });

  it('finds the threshold between two groups and binarizes', () => {
    const img = picture([[40, 42, 44, 46, 200, 202, 204, 206]]);
    const t = otsuThreshold(img);
    expect(t).toBeGreaterThanOrEqual(46);
    expect(t).toBeLessThan(200);
    expect(grey(binarize(img, t))).toEqual([0, 0, 0, 0, 255, 255, 255, 255]);
  });

  it('scales with hard edges and turns by quarters', () => {
    const img = picture([[0, 255], [255, 0]]);
    expect(grey(scaleNearest(img, 2))).toEqual([0, 0, 255, 255, 0, 0, 255, 255, 255, 255, 0, 0, 255, 255, 0, 0]);
    const wide = picture([[1, 2, 3]]);
    const turned = rotateQuarter(wide, 1);
    expect([turned.width, turned.height]).toEqual([1, 3]);
    expect(grey(turned)).toEqual([1, 2, 3]);
    expect(grey(rotateQuarter(wide, 2))).toEqual([3, 2, 1]);
    expect(grey(rotateQuarter(rotateQuarter(wide, 3), 1))).toEqual([1, 2, 3]);
  });
});

describe('variants of a bad photo', () => {
  const img = picture([[90, 100, 110, 120], [95, 105, 115, 125]]);

  it('tries inverted, stretched, binarized, upscaled and turned in that order and stops at the first hit', () => {
    const tried = [];
    const decode = (data, w, h, { inversionAttempts }) => { tried.push([w, h, inversionAttempts]); return tried.length === 3 ? { data: 'O-CODE' } : null; };
    expect(decodeVariants(img, decode)).toEqual(['O-CODE']);
    expect(tried).toEqual([[4, 2, 'attemptBoth'], [4, 2, 'attemptBoth'], [4, 2, 'attemptBoth']]);
  });

  it('goes through all variants, turns only without a native detector, and keeps looking until a wanted code', () => {
    const tried = [];
    const all = decodeVariants(img, (d, w, h) => { tried.push(`${w}x${h}`); return { data: tried.length === 1 ? 'PAY' : 'O-RECEIPT' }; },
      { stopWhen: codes => codes.some(c => c.startsWith('O-')) });
    expect(all).toEqual(['PAY', 'O-RECEIPT']);
    const none = [];
    decodeVariants(img, (d, w, h) => { none.push(`${w}x${h}`); return null; });
    expect(none).toEqual(['4x2', '4x2', '4x2', '8x4', '2x4', '4x2', '2x4']);
    const plain = [];
    decodeVariants(img, (d, w, h) => { plain.push(`${w}x${h}`); return null; }, { rotations: false });
    expect(plain).toHaveLength(4);
  });
});
