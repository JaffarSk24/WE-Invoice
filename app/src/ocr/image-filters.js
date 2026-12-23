// Picture filters that help the QR search on bad photos of receipts:
// faded thermal paper (contrast stretch), uneven light (Otsu threshold),
// a small code far from the lens (upscale) and a slip held sideways
// (rotation). They work on the ImageData shape {data, width, height} with
// RGBA bytes and return the same shape, so jsQR reads the result directly.
// No DOM: pure and testable.

const make = (width, height) => ({ data: new Uint8ClampedArray(width * height * 4), width, height });

// Luma of one pixel (ITU-R BT.601 weights, integer arithmetic).
const lumaAt = (d, i) => (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000;

function put(out, i, v) {
  out.data[i] = v;
  out.data[i + 1] = v;
  out.data[i + 2] = v;
  out.data[i + 3] = 255;
}

/** The picture in shades of grey. */
export function toGray(img) {
  const out = make(img.width, img.height);
  for (let i = 0; i < img.data.length; i += 4) put(out, i, Math.round(lumaAt(img.data, i)));
  return out;
}

/** Histogram of luma, 256 bins. */
export function histogram(img) {
  const bins = new Array(256).fill(0);
  for (let i = 0; i < img.data.length; i += 4) bins[Math.round(lumaAt(img.data, i))] += 1;
  return bins;
}

function percentile(bins, total, p) {
  const target = total * p;
  let seen = 0;
  for (let v = 0; v < 256; v += 1) {
    seen += bins[v];
    if (seen > 0 && seen >= target) return v;
  }
  return 255;
}

/** Grey with the darkest lowPct and the lightest (1 - highPct) of pixels clipped, the rest spread over 0..255. */
export function contrastStretch(img, lowPct = 0.02, highPct = 0.98) {
  const bins = histogram(img);
  const total = img.width * img.height;
  const lo = percentile(bins, total, lowPct);
  const hi = percentile(bins, total, highPct);
  const span = Math.max(1, hi - lo);
  const out = make(img.width, img.height);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = Math.round(((lumaAt(img.data, i) - lo) * 255) / span);
    put(out, i, Math.max(0, Math.min(255, v)));
  }
  return out;
}

/** The threshold that best separates dark from light (Otsu's method). */
export function otsuThreshold(img) {
  const bins = histogram(img);
  const total = img.width * img.height;
  let sumAll = 0;
  for (let v = 0; v < 256; v += 1) sumAll += v * bins[v];
  let sumDark = 0;
  let dark = 0;
  let best = 0;
  let threshold = 127;
  for (let v = 0; v < 256; v += 1) {
    dark += bins[v];
    if (!dark) continue;
    const light = total - dark;
    if (!light) break;
    sumDark += v * bins[v];
    const meanDark = sumDark / dark;
    const meanLight = (sumAll - sumDark) / light;
    const between = dark * light * (meanDark - meanLight) ** 2;
    if (between > best) {
      best = between;
      threshold = v;
    }
  }
  return threshold;
}

/** Black for luma at or below the threshold, white above. */
export function binarize(img, threshold = otsuThreshold(img)) {
  const out = make(img.width, img.height);
  for (let i = 0; i < img.data.length; i += 4) put(out, i, lumaAt(img.data, i) <= threshold ? 0 : 255);
  return out;
}

/** Scaled by a factor with the nearest pixel (keeps the hard edges of QR modules). */
export function scaleNearest(img, factor) {
  const width = Math.max(1, Math.round(img.width * factor));
  const height = Math.max(1, Math.round(img.height * factor));
  const out = make(width, height);
  for (let y = 0; y < height; y += 1) {
    const sy = Math.min(img.height - 1, Math.floor(y / factor));
    for (let x = 0; x < width; x += 1) {
      const sx = Math.min(img.width - 1, Math.floor(x / factor));
      const s = (sy * img.width + sx) * 4;
      const o = (y * width + x) * 4;
      out.data[o] = img.data[s];
      out.data[o + 1] = img.data[s + 1];
      out.data[o + 2] = img.data[s + 2];
      out.data[o + 3] = 255;
    }
  }
  return out;
}

/** Turned clockwise by a number of quarter turns. */
export function rotateQuarter(img, turns) {
  const t = ((turns % 4) + 4) % 4;
  if (!t) return img;
  const swap = t % 2 === 1;
  const width = swap ? img.height : img.width;
  const height = swap ? img.width : img.height;
  const out = make(width, height);
  for (let y = 0; y < img.height; y += 1) {
    for (let x = 0; x < img.width; x += 1) {
      const [nx, ny] = t === 1 ? [img.height - 1 - y, x] : t === 2 ? [img.width - 1 - x, img.height - 1 - y] : [y, img.width - 1 - x];
      const s = (y * img.width + x) * 4;
      const o = (ny * width + nx) * 4;
      for (let k = 0; k < 4; k += 1) out.data[o + k] = img.data[s + k];
    }
  }
  return out;
}
