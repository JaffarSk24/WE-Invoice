// The scanner's tones: frequency per kind, nothing when muted.
import { describe, it, expect, beforeEach } from 'vitest';
import { beep, setMuted, isMuted, resetBeep } from './beep.js';
import { resetPrefsCache } from '../prefs.js';

function fakeWindow() {
  const started = [];
  class AudioContext {
    constructor() { this.currentTime = 0; this.destination = {}; this.state = 'running'; }
    createGain() { return { gain: { value: 0 }, connect() {} }; }
    createOscillator() {
      const osc = { frequency: { value: 0 }, connect() {}, start(at) { started.push([osc.frequency.value, at]); }, stop() {} };
      return osc;
    }
  }
  return { win: { AudioContext }, started };
}

beforeEach(() => {
  resetBeep();
  resetPrefsCache();
  try { localStorage.clear(); } catch (e) { /* no storage in this environment */ }
  setMuted(false);
});

describe('beep', () => {
  it('plays 880 Hz for a read receipt, two 660 Hz for a duplicate, 220 Hz for an error', () => {
    const { win, started } = fakeWindow();
    expect(beep('ok', win)).toBe(true);
    beep('duplicate', win);
    beep('error', win);
    expect(started.map(s => s[0])).toEqual([880, 660, 660, 220]);
  });

  it('stays quiet when muted, and remembers it', () => {
    const { win, started } = fakeWindow();
    setMuted(true);
    expect(isMuted()).toBe(true);
    expect(beep('ok', win)).toBe(false);
    expect(started).toEqual([]);
  });

  it('does nothing without audio', () => {
    expect(beep('ok', {})).toBe(false);
  });
});
