// @vitest-environment happy-dom
// The camera scanner takes each eKasa receipt once, ignores other codes and stops the camera on close.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { openReceiptScanner, captureName, aimArea } from './receipt-scanner.js';
import { setMuted, resetBeep } from '../../ui/beep.js';

const ID = 'O-0123456789ABCDEF0123456789ABCDEF';
const OTHER = 'O-FEDCBA9876543210FEDCBA9876543210';
const BOOKED = { seller: { name: 'Kaviareň Vzor' }, issueDate: '2026-12-01', currency: 'EUR', totals: { gross: '4.80' } };

function fakeCamera() {
  const track = { stopped: false, stop() { track.stopped = true; } };
  const stream = { getTracks: () => [track], getVideoTracks: () => [track] };
  Object.defineProperty(globalThis.navigator, 'mediaDevices', {
    configurable: true, value: { getUserMedia: vi.fn(async () => stream), enumerateDevices: async () => [{ kind: 'videoinput', deviceId: 'a', label: 'FaceTime' }] }
  });
  Object.defineProperty(globalThis.HTMLMediaElement.prototype, 'srcObject', { configurable: true, get() { return this._src || null; }, set(v) { this._src = v; } });
  vi.spyOn(globalThis.HTMLMediaElement.prototype, 'play').mockImplementation(async () => {});
  return track;
}

function fakeWindow(frames) {
  const started = [];
  class BarcodeDetector { static async getSupportedFormats() { return ['qr_code']; } async detect() { const codes = frames.shift() || []; return codes.map(rawValue => ({ rawValue })); } }
  class AudioContext {
    constructor() { this.currentTime = 0; this.destination = {}; }
    createGain() { return { gain: {}, connect() {} }; }
    createOscillator() { const o = { frequency: {}, connect() {}, start() { started.push(o.frequency.value); }, stop() {} }; return o; }
  }
  return { win: { BarcodeDetector, AudioContext, navigator: globalThis.navigator }, started };
}

let clock;
let track;
beforeEach(() => {
  track = fakeCamera();
  setMuted(false);
  resetBeep();
  clock = new Date(2026, 11, 20, 14, 30, 5).getTime();
});
afterEach(() => { document.body.replaceChildren(); vi.restoreAllMocks(); });

function open(frames, extra = {}) {
  const captured = [];
  const { win, started } = fakeWindow(frames);
  const scanner = openReceiptScanner({
    win, autoLoop: false, now: () => new Date(clock), grab: async () => new Blob(['jpg'], { type: 'image/jpeg' }),
    onCapture: (file, info) => captured.push([file.name, info.qrText]), ...extra
  });
  return { scanner, captured, started };
}

describe('receipt scanner', () => {
  it('takes one picture per receipt with its code and beeps', async () => {
    const { scanner, captured, started } = open([[ID]]);
    await scanner.ready;
    await scanner.scanOnce();
    expect(captured).toEqual([['blok-20261220-143005-1.jpg', ID]]);
    expect(started).toEqual([880]);
  });

  it('takes the same receipt once and gives the duplicate tone, also for one already in the books', async () => {
    const { scanner, captured, started } = open([[ID], [], [], [], [], [ID], [OTHER]], { isKnown: code => (code === OTHER ? BOOKED : null) });
    await scanner.ready;
    await scanner.scanOnce();
    clock += 2000;
    for (let i = 0; i < 5; i += 1) await scanner.scanOnce();
    clock += 2000;
    await scanner.scanOnce();
    expect(captured).toHaveLength(1);
    expect(started).toEqual([880, 660, 660, 660, 660]);
  });

  it('stays quiet while a receipt already taken is held in front of the camera, also when a frame misses it', async () => {
    const { scanner, captured, started } = open([[ID], [ID], [], [ID], [OTHER, ID], [], [], [], [], [ID]]);
    await scanner.ready;
    for (let i = 0; i < 4; i += 1) { await scanner.scanOnce(); clock += 5000; }
    expect(started).toEqual([880]);
    for (let i = 0; i < 6; i += 1) { await scanner.scanOnce(); clock += 5000; }
    expect(captured.map(c => c[1])).toEqual([ID, OTHER]);
    expect(started).toEqual([880, 880, 660, 660]);
  });

  it('takes a receipt again when nothing was stored from it, once it is shown again', async () => {
    const { scanner, captured } = open([[ID], [ID], [], [], [], [], [ID]]);
    await scanner.ready;
    await scanner.scanOnce();
    scanner.release(ID);
    for (let i = 0; i < 5; i += 1) { clock += 5000; await scanner.scanOnce(); }
    expect(captured).toHaveLength(1);
    await scanner.scanOnce();
    expect(captured.map(c => c[1])).toEqual([ID, ID]);
  });

  it('ignores a code that is no eKasa receipt and codes right after a capture', async () => {
    const { scanner, captured } = open([['SPD*1.0*ACC:SK0000000000000000000000'], [ID], [OTHER]]);
    await scanner.ready;
    await scanner.scanOnce();
    await scanner.scanOnce();
    clock += 500;
    await scanner.scanOnce();
    expect(captured.map(c => c[1])).toEqual([ID]);
  });

  it('takes a picture without a code with the shutter, and stops the camera when closed', async () => {
    const closed = vi.fn();
    const { scanner, captured } = open([], { onClose: closed });
    await scanner.ready;
    document.querySelector('[data-action="shutter"]').click();
    await new Promise(r => setTimeout(r, 0));
    expect(captured).toEqual([['blok-20261220-143005-1.jpg', null]]);
    scanner.setCounts({ read: 2, waiting: 1, failed: 0 });
    expect(document.querySelector('[data-role="counter"]').textContent).toContain('2');
    scanner.close();
    expect(track.stopped).toBe(true);
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it('shows the frame to aim the code into and colours it by what happened to the code', async () => {
    const { scanner } = open([[ID], [OTHER]], { isKnown: code => (code === OTHER ? BOOKED : null) });
    await scanner.ready;
    const view = document.querySelector('.scan-view');
    expect(view.querySelector('video')).not.toBeNull();
    expect(view.querySelector('.scan-aim')).not.toBeNull();
    expect(view.querySelector('.scan-aim-hint').textContent).not.toBe('');
    await scanner.scanOnce();
    expect(view.classList.contains('is-taken')).toBe(true);
    clock += 2000;
    await scanner.scanOnce();
    expect([view.classList.contains('is-taken'), view.classList.contains('is-known')]).toEqual([false, true]);
  });

  it('lists each receipt, the newest on top, and one already in the books once', async () => {
    const { scanner } = open([[OTHER], [], [], [], [], [OTHER]], { isKnown: () => BOOKED });
    await scanner.ready;
    const list = document.querySelector('.scan-list');
    expect(list.hidden).toBe(true);
    await scanner.scanOnce();
    clock += 2000;
    for (let i = 0; i < 5; i += 1) await scanner.scanOnce();
    expect([...list.children].map(li => li.dataset.state)).toEqual(['known']);
    expect(list.firstChild.textContent).toContain('Kaviareň Vzor');
    const entry = scanner.addEntry();
    expect([...list.children].map(li => li.dataset.state)).toEqual(['reading', 'known']);
    const doc = { seller: { name: 'Papiernictvo Vzor' }, issueDate: '2026-12-20', currency: 'EUR', totals: { gross: '12.50' } };
    entry.set('read', doc);
    expect(list.firstChild.dataset.state).toBe('read');
    expect(list.firstChild.textContent).toMatch(/Papiernictvo Vzor.*2026.*12[.,]50/);
    entry.set('read', { ...doc, inbox: { ekasaLookup: { state: 'PENDING' } } });
    expect(list.firstChild.dataset.state).toBe('waiting');
  });

  it('tries a receipt again when no picture could be taken', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    let tries = 0;
    const grab = async () => { tries += 1; if (tries === 1) throw new Error('No picture'); return new Blob(['jpg'], { type: 'image/jpeg' }); };
    const { scanner, captured } = open([[ID], [ID]], { grab });
    await scanner.ready;
    await scanner.scanOnce();
    clock += 2000;
    await scanner.scanOnce();
    expect(captured.map(c => c[1])).toEqual([ID]);
  });

  it('does not use a detector that has no QR codes', async () => {
    const detect = vi.fn(async () => []);
    class BarcodeDetector { static async getSupportedFormats() { return ['ean_13']; } detect = detect; }
    const scanner = openReceiptScanner({ win: { BarcodeDetector, navigator: globalThis.navigator }, autoLoop: false, onCapture: () => {} });
    await scanner.ready;
    await scanner.scanOnce();
    expect(detect).not.toHaveBeenCalled();
  });

  it('searches the middle square of the picture first', () => {
    expect(aimArea(1920, 1080)).toEqual({ x: 555, y: 135, w: 810, h: 810 });
    expect(aimArea(1080, 1920)).toEqual({ x: 135, y: 555, w: 810, h: 810 });
  });

  it('names a capture by local time', () => {
    expect(captureName(new Date(2026, 0, 2, 3, 4, 5), 12)).toBe('blok-20260102-030405-12.jpg');
  });
});
