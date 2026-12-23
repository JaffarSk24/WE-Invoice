// @vitest-environment happy-dom
// The camera scanner takes each eKasa receipt once, ignores other codes and stops the camera on close.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { openReceiptScanner, captureName } from './receipt-scanner.js';
import { setMuted, resetBeep } from '../../ui/beep.js';

const ID = 'O-0123456789ABCDEF0123456789ABCDEF';
const OTHER = 'O-FEDCBA9876543210FEDCBA9876543210';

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
  class BarcodeDetector { async detect() { const codes = frames.shift() || []; return codes.map(rawValue => ({ rawValue })); } }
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
    const { scanner, captured, started } = open([[ID], [ID], [OTHER]], { isKnown: code => code === OTHER });
    await scanner.ready;
    await scanner.scanOnce();
    clock += 2000;
    await scanner.scanOnce();
    clock += 2000;
    await scanner.scanOnce();
    expect(captured).toHaveLength(1);
    expect(started).toEqual([880, 660, 660, 660, 660]);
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

  it('names a capture by local time', () => {
    expect(captureName(new Date(2026, 0, 2, 3, 4, 5), 12)).toBe('blok-20260102-030405-12.jpg');
  });
});
