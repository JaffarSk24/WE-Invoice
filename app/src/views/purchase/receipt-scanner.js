// The receipt scanner: a live camera that reads receipt after receipt.
// Each eKasa QR code it sees freezes the frame into a photo, beeps and
// hands the photo with the code to the Inbox, which reads it in the
// background while the next receipt is held up. A receipt seen again in
// this run, or already in the books, gives the duplicate tone and is not
// taken twice; a QR code that is no eKasa receipt (PAY by square on a
// slip) is ignored. A receipt without a readable code is taken with the
// shutter button and read from the picture. A frame over the picture shows
// where to hold the code and turns green when one is taken; the code is
// read anywhere in the picture. What was read is listed under the camera.
import { parseEkasaQr } from '@we-invoice/core';
import { h, icon } from '../../ui/dom.js';
import { refreshIcons } from '../../ui/icons.js';
import { openModal } from '../../ui/modal.js';
import { showToast } from '../../ui/toast.js';
import { t } from '../../i18n/index.js';
import { getPrefs, setPref } from '../../prefs.js';
import { startCamera } from '../stock/scan.js';
import { beep, isMuted, setMuted } from '../../ui/beep.js';
import { createScanList } from './receipt-scan-list.js';

const CAMERA_PREF = 'receiptScannerCamera';
// The detector looks four times a second; the jsQR fallback is slower, so less often.
const DETECTOR_MS = 250;
const FALLBACK_MS = 400;
// After a capture codes are ignored a moment, so the user can swap the receipt.
const QUIET_MS = 1500;
// A receipt still held up after it was taken is no repeat: it counts as shown again only after more frames than this without it (a detector misses one now and then, and a frame takes jsQR long).
const HELD_FRAMES = 3;
// How long the frame keeps the colour of what happened to a code.
const MARK_MS = 900;
// The part of the picture around the frame, searched first by the fallback.
const AIM_SHARE = 0.75;

const pad = (n) => String(n).padStart(2, '0');

/** The file name of a capture, in local time: blok-20261220-143005-3.jpg. */
export function captureName(date, n) {
  const day = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;
  return `blok-${day}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}-${n}.jpg`;
}

// The current frame at the full resolution of the camera, as a JPEG.
async function grabFrame(video) {
  const canvas = document.createElement('canvas');
  canvas.width = video.videoWidth || 1280;
  canvas.height = video.videoHeight || 720;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('No canvas to take the picture');
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) => canvas.toBlob(b => (b ? resolve(b) : reject(new Error('No picture'))), 'image/jpeg', 0.92));
}

function drawn(video, { x, y, w, h: height }) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(video, x, y, w, height, 0, 0, w, height);
  return canvas;
}

/** The square in the middle of a picture, where the frame on the screen is. */
export function aimArea(width, height) {
  const side = Math.round(Math.min(width, height) * AIM_SHARE);
  return { x: Math.round((width - side) / 2), y: Math.round((height - side) / 2), w: side, h: side };
}

// Codes in the current frame without a native detector, by jsQR: first where the code is aimed, then the whole picture.
async function fallbackCodes(video) {
  const { videoWidth: w = 0, videoHeight: height = 0 } = video;
  if (!w || !height) return [];
  const { findQrCodes, findQrCode } = await import('../../ocr/qr.js');
  const aimed = drawn(video, aimArea(w, height));
  const code = aimed && await findQrCode(aimed);
  if (code && parseEkasaQr(code)) return [code];
  const whole = drawn(video, { x: 0, y: 0, w, h: height });
  return whole ? findQrCodes(whole, { variants: false }) : [];
}

// The browser's detector, or null where it cannot read QR codes: some systems have the class without the format.
async function qrDetector(win) {
  const Detector = win.BarcodeDetector;
  if (typeof Detector === 'undefined') return null;
  try {
    const formats = await Detector.getSupportedFormats();
    return formats.includes('qr_code') ? new Detector({ formats: ['qr_code'] }) : null;
  } catch (e) {
    console.warn('BarcodeDetector not usable, reading codes with jsQR', e);
    return null;
  }
}

const receiptKey = (code) => {
  const r = parseEkasaQr(code);
  return r ? (r.receiptId || r.okp) : null;
};

/**
 * Opens the scanner.
 * @param {{onCapture: (file: File, info: {qrText: string|null}) => void, isKnown?: (qrText: string) => object|null, onClose?: () => void,
 *   win?: object, grab?: (video) => Promise<Blob>, now?: () => Date, autoLoop?: boolean}} options
 *   isKnown: the document that already holds the receipt of a code
 * @returns {{close: () => void, setCounts: (c: {read: number, waiting: number, failed: number}) => void, addEntry: () => {set: Function}, release: (qrText: string|null) => void,
 *   scanOnce: () => Promise<void>, ready: Promise<void>}}
 *   addEntry: a line of the list under the camera for a receipt being read;
 *   release: nothing was stored from this code, so the receipt is taken again when it is shown again
 */
export function openReceiptScanner(options) {
  const { onCapture, isKnown = () => null, onClose = () => {} } = options;
  const { win = globalThis, grab = grabFrame, now = () => new Date(), autoLoop = true } = options;
  const video = h('video', { class: 'scan-video', autoplay: true, muted: true, playsinline: true });
  const view = h('div', { class: 'scan-view' }, video, h('div', { class: 'scan-aim', 'aria-hidden': 'true' }), h('p', { class: 'scan-aim-hint' }, t('receipts.scan.aim')));
  const list = createScanList();
  const counter = h('p', { class: 'muted', 'aria-live': 'polite', dataset: { role: 'counter' } });
  const cameras = h('select', { class: 'input', 'aria-label': t('receipts.scan.camera'), hidden: true });
  const muteButton = h('button', { type: 'button', class: 'btn btn-ghost btn-sm', dataset: { action: 'mute' } });
  const seen = new Set();
  const told = new Set();
  // Receipts handled and still in the picture, each with the frames in a row it was missing from.
  const held = new Map();
  let camera = null;
  let timer = null;
  let markTimer = null;
  let closed = false;
  let quietUntil = 0;
  let taken = 0;
  let detector = null;

  const showMute = () => {
    muteButton.replaceChildren(icon(isMuted() ? 'volume-x' : 'volume-2'), t(isMuted() ? 'receipts.scan.unmute' : 'receipts.scan.mute'));
    refreshIcons(muteButton);
  };
  muteButton.addEventListener('click', () => { setMuted(!isMuted()); showMute(); });
  showMute();
  const setCounts = ({ read = 0, waiting = 0, failed = 0 } = {}) => { counter.textContent = t('receipts.scan.counter', { read, waiting, failed }); };
  setCounts();

  // The frame turns green for a receipt taken, amber for one already known.
  const mark = (name) => {
    clearTimeout(markTimer);
    view.classList.remove('is-taken', 'is-known');
    view.classList.add(name);
    markTimer = setTimeout(() => view.classList.remove(name), MARK_MS);
  };

  async function capture(qrText) {
    taken += 1;
    const blob = await grab(video);
    const file = new File([blob], captureName(now(), taken), { type: 'image/jpeg' });
    beep('ok', win);
    mark('is-taken');
    onCapture(file, { qrText });
  }

  async function onCode(code) {
    const key = receiptKey(code);
    if (!key) return;
    const at = now().getTime();
    // Only a code already handled is held; one that came in the quiet moment is still to be taken.
    if (held.has(key) || at < quietUntil) return;
    held.set(key, 0);
    quietUntil = at + QUIET_MS;
    const known = isKnown(code);
    if (seen.has(key) || known) {
      beep('duplicate', win);
      mark('is-known');
      // One from the books is told once; one of this run already has its line.
      if (!seen.has(key) && !told.has(key)) list.add().set('known', known);
      told.add(key);
      return;
    }
    seen.add(key);
    try {
      await capture(code);
    } catch (e) {
      // No picture could be taken: the receipt is tried again with the next frame.
      seen.delete(key);
      held.delete(key);
      console.error('No picture taken', e);
    }
  }

  async function scanOnce() {
    if (closed) return;
    let codes = [];
    try {
      codes = detector ? (await detector.detect(video)).map(f => f.rawValue).filter(Boolean) : await fallbackCodes(video);
    } catch (e) {
      // Mostly the frame was not ready yet; a detector that cannot work at all is given up for jsQR.
      if (e && e.name === 'NotSupportedError') detector = null;
    }
    const keys = new Set(codes.map(receiptKey));
    for (const [key, missed] of [...held]) {
      if (keys.has(key)) held.set(key, 0);
      else if (missed >= HELD_FRAMES) held.delete(key);
      else held.set(key, missed + 1);
    }
    for (const code of codes) await onCode(code);
  }

  const loop = async () => {
    await scanOnce();
    if (!closed) timer = setTimeout(loop, detector ? DETECTOR_MS : FALLBACK_MS);
  };

  const stop = () => {
    closed = true;
    clearTimeout(timer);
    clearTimeout(markTimer);
    if (camera) camera.stop();
  };

  const shutter = h('button', { type: 'button', class: 'btn', dataset: { action: 'shutter' }, onclick: () => capture(null).catch(e => console.error('No picture taken', e)) },
    icon('camera'), t('receipts.scan.shutter'));
  const body = h('div', { class: 'scan-camera receipt-scanner' },
    view,
    h('p', { class: 'muted small' }, t('receipts.scan.hint')),
    h('div', { class: 'receipt-scanner-tools' }, shutter, muteButton, cameras),
    counter, list.el);
  const modal = openModal({
    title: t('receipts.scan.title'),
    body,
    actions: [{ label: t('receipts.scan.done'), kind: 'primary', onClick: (m) => m.close() }],
    onClose: () => { stop(); onClose(); }
  });

  async function start(deviceId) {
    if (camera) camera.stop();
    camera = await startCamera(video, { deviceId });
    if (closed) camera.stop();
  }

  cameras.addEventListener('change', () => {
    setPref(CAMERA_PREF, cameras.value || null);
    start(cameras.value || null).catch(e => console.error('Camera not available', e));
  });

  async function listCameras() {
    const devices = await win.navigator.mediaDevices.enumerateDevices?.() || [];
    const videos = devices.filter(d => d.kind === 'videoinput');
    if (videos.length < 2) return;
    cameras.replaceChildren(...videos.map((d, i) => h('option', { value: d.deviceId }, d.label || `${t('receipts.scan.camera')} ${i + 1}`)));
    cameras.value = getPrefs()[CAMERA_PREF] || videos[0].deviceId;
    cameras.hidden = false;
  }

  const ready = (async () => {
    detector = await qrDetector(win);
    try {
      const chosen = getPrefs()[CAMERA_PREF] || null;
      // A remembered camera that is gone (an iPhone out of reach) falls back to the default one.
      await start(chosen).catch((e) => { if (!chosen || (e && e.name === 'NotAllowedError')) throw e; return start(null); });
    } catch (e) {
      console.error('Camera not available', e);
      modal.close();
      showToast(t(e && e.name === 'NotAllowedError' ? 'receipts.scan.cameraDenied' : 'receipts.scan.cameraFailed'), { type: 'error', duration: 12000 });
      return;
    }
    listCameras().catch(e => console.warn('Cameras could not be listed', e));
    if (autoLoop && !closed) loop();
  })();

  return { close: () => modal.close(), setCounts, addEntry: list.add, release: (code) => { seen.delete(receiptKey(code)); }, scanOnce, ready };
}
