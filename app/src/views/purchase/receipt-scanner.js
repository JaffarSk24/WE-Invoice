// The receipt scanner: a live camera that reads receipt after receipt.
// Each eKasa QR code it sees freezes the frame into a photo, beeps and
// hands the photo with the code to the Inbox, which reads it in the
// background while the next receipt is held up. A receipt seen again in
// this run, or already in the books, gives the duplicate tone and is not
// taken twice; a QR code that is no eKasa receipt (PAY by square on a
// slip) is ignored. A receipt without a readable code is taken with the
// shutter button and read from the picture.
import { parseEkasaQr } from '@we-invoice/core';
import { h, icon } from '../../ui/dom.js';
import { refreshIcons } from '../../ui/icons.js';
import { openModal } from '../../ui/modal.js';
import { showToast } from '../../ui/toast.js';
import { t } from '../../i18n/index.js';
import { getPrefs, setPref } from '../../prefs.js';
import { startCamera } from '../stock/scan.js';
import { beep, isMuted, setMuted } from '../../ui/beep.js';

const CAMERA_PREF = 'receiptScannerCamera';
// The detector looks four times a second; the jsQR fallback is slower, so less often.
const DETECTOR_MS = 250;
const FALLBACK_MS = 400;
// After a capture codes are ignored a moment, so the user can swap the receipt.
const QUIET_MS = 1500;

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

// Codes in the current frame without a native detector: the frame drawn and searched by jsQR.
async function fallbackCodes(video) {
  const canvas = document.createElement('canvas');
  canvas.width = video.videoWidth || 0;
  canvas.height = video.videoHeight || 0;
  const ctx = canvas.width && canvas.getContext('2d');
  if (!ctx) return [];
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
  const { findQrCodes } = await import('../../ocr/qr.js');
  return findQrCodes(canvas, { variants: false });
}

const receiptKey = (code) => {
  const r = parseEkasaQr(code);
  return r ? (r.receiptId || r.okp) : null;
};

/**
 * Opens the scanner.
 * @param {{onCapture: (file: File, info: {qrText: string|null}) => void, isKnown?: (qrText: string) => boolean, onClose?: () => void,
 *   win?: object, grab?: (video) => Promise<Blob>, now?: () => Date, autoLoop?: boolean}} options
 *   isKnown: whether the receipt of a code is already in the books
 * @returns {{close: () => void, setCounts: (c: {read: number, waiting: number, failed: number}) => void, scanOnce: () => Promise<void>, ready: Promise<void>}}
 */
export function openReceiptScanner(options) {
  const { onCapture, isKnown = () => false, onClose = () => {} } = options;
  const { win = globalThis, grab = grabFrame, now = () => new Date(), autoLoop = true } = options;
  const video = h('video', { class: 'scan-video', autoplay: true, muted: true, playsinline: true });
  const counter = h('p', { class: 'muted', 'aria-live': 'polite', dataset: { role: 'counter' } });
  const cameras = h('select', { class: 'input', 'aria-label': t('receipts.scan.camera'), hidden: true });
  const muteButton = h('button', { type: 'button', class: 'btn btn-ghost btn-sm', dataset: { action: 'mute' } });
  const seen = new Set();
  let camera = null;
  let timer = null;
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

  const flash = () => {
    video.classList.add('is-captured');
    setTimeout(() => video.classList.remove('is-captured'), 200);
  };

  async function capture(qrText) {
    taken += 1;
    const blob = await grab(video);
    const file = new File([blob], captureName(now(), taken), { type: 'image/jpeg' });
    beep('ok', win);
    flash();
    onCapture(file, { qrText });
  }

  async function onCode(code) {
    const key = receiptKey(code);
    if (!key || now().getTime() < quietUntil) return;
    quietUntil = now().getTime() + QUIET_MS;
    if (seen.has(key) || isKnown(code)) {
      beep('duplicate', win);
      return;
    }
    seen.add(key);
    await capture(code);
  }

  async function scanOnce() {
    if (closed) return;
    let codes = [];
    try {
      codes = detector ? (await detector.detect(video)).map(f => f.rawValue).filter(Boolean) : await fallbackCodes(video);
    } catch (e) { /* the frame was not ready yet */ }
    for (const code of codes) await onCode(code);
  }

  const loop = async () => {
    await scanOnce();
    if (!closed) timer = setTimeout(loop, detector ? DETECTOR_MS : FALLBACK_MS);
  };

  const stop = () => {
    closed = true;
    clearTimeout(timer);
    if (camera) camera.stop();
  };

  const shutter = h('button', { type: 'button', class: 'btn', dataset: { action: 'shutter' }, onclick: () => capture(null).catch(e => console.error('No picture taken', e)) },
    icon('camera'), t('receipts.scan.shutter'));
  const body = h('div', { class: 'scan-camera receipt-scanner' },
    video, counter,
    h('p', { class: 'muted small' }, t('receipts.scan.hint')),
    h('div', { class: 'receipt-scanner-tools' }, shutter, muteButton, cameras));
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
    if (typeof win.BarcodeDetector !== 'undefined') {
      try { detector = new win.BarcodeDetector({ formats: ['qr_code'] }); } catch (e) { detector = null; }
    }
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

  return { close: () => modal.close(), setCounts, scanOnce, ready };
}
