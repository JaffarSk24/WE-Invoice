// The main window keeps the page working at full speed when it is not in
// front: downloads that pause between requests are not slowed down by the
// browser, and the page stays sandboxed and isolated.
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import os from 'node:os';

const require = createRequire(import.meta.url);
const { createMainWindow, WEB_PREFERENCES } = require('./window.cjs');

describe('the main window', () => {
  it('opens a sandboxed, isolated page whose timers are not throttled in the background', () => {
    let options = null;
    class BrowserWindow {
      constructor(o) { options = o; this.webContents = { send() {} }; }
      on() {} isDestroyed() { return false; } loadURL() {} maximize() {}
      getBounds() { return { x: 0, y: 0, width: 1280, height: 800 }; } isMaximized() { return false; }
    }
    const screen = { getAllDisplays: () => [{ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }] };
    const ipcMain = { on() {}, handle() {}, removeListener() {} };
    const main = createMainWindow({ BrowserWindow, screen, shell: {}, ipcMain, userData: os.tmpdir() + '/we-window-test-none', preload: '/p.cjs', hooks: { hideOnClose: () => false, needsFlush: () => false } });
    main.create('app://index.html', { show: false });
    expect(options.webPreferences).toEqual({ ...WEB_PREFERENCES, preload: '/p.cjs' });
    expect(options.webPreferences).toMatchObject({ backgroundThrottling: false, sandbox: true, contextIsolation: true, nodeIntegration: false });
  });
});
