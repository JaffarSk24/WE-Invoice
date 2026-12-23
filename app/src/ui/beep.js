// Short tones for the receipt scanner, made by an oscillator: no sound
// files, no dependency. One AudioContext is shared and made on the first
// call (which follows a click, so autoplay rules do not block it). Muting
// is remembered on the device.
import { getPrefs, setPref } from '../prefs.js';

const PREF = 'receiptScannerMuted';
const GAIN = 0.15;
// Hz and milliseconds of each tone of a kind.
export const TONES = Object.freeze({
  ok: [[880, 90]],
  duplicate: [[660, 60], [660, 60]],
  error: [[220, 200]]
});

let context = null;

function audio(win) {
  if (context) return context;
  const Ctx = win.AudioContext || win.webkitAudioContext;
  if (!Ctx) return null;
  context = new Ctx();
  return context;
}

export function isMuted() {
  return getPrefs()[PREF] === true;
}

export function setMuted(muted) {
  setPref(PREF, Boolean(muted));
}

/**
 * Plays the tone of a kind unless muted.
 * @param {'ok'|'duplicate'|'error'} kind
 * @returns {boolean} whether a tone was started
 */
export function beep(kind, win = globalThis) {
  if (isMuted() || !TONES[kind]) return false;
  let ctx;
  try {
    ctx = audio(win);
  } catch (e) {
    console.warn('No sound here', e);
    return false;
  }
  if (!ctx) return false;
  if (ctx.state === 'suspended' && ctx.resume) ctx.resume().catch(() => {});
  let at = ctx.currentTime;
  for (const [hz, ms] of TONES[kind]) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = hz;
    gain.gain.value = GAIN;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(at);
    osc.stop(at + ms / 1000);
    // A short pause between the two tones of a duplicate.
    at += (ms + 40) / 1000;
  }
  return true;
}

// For tests: forget the shared context.
export function resetBeep() {
  context = null;
}
