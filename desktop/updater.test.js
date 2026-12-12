// The checksum of an update download: a release that lists latest-mac.yml /
// latest.yml is never installed without a matching sha512, and that file
// is read before the big download. updater.cjs needs Electron only for
// `app`, so a stand-in is put in the module cache and the real code runs
// against a mocked fetch, with the feed of a test server (no network).
import { describe, it, expect, afterEach, afterAll, vi } from 'vitest';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

const require = createRequire(import.meta.url);
const FEED = 'https://feed.test/releases/latest';
const userData = mkdtempSync(join(tmpdir(), 'we-updater-'));
const electronPath = require.resolve('electron');
const original = require.cache[electronPath];
require.cache[electronPath] = {
  id: electronPath, filename: electronPath, loaded: true,
  exports: { app: { getVersion: () => '0.1.0', getPath: (name) => (name === 'userData' ? userData : '/tmp'), isPackaged: false }, shell: {} }
};
const previousFeed = process.env.WE_INVOICE_UPDATE_FEED;
process.env.WE_INVOICE_UPDATE_FEED = FEED;
const updaterPath = require.resolve('./updater.cjs');
delete require.cache[updaterPath];
const updater = require('./updater.cjs');
const originalFetch = globalThis.fetch;

afterAll(() => {
  delete require.cache[updaterPath];
  if (original) require.cache[electronPath] = original; else delete require.cache[electronPath];
  if (previousFeed === undefined) delete process.env.WE_INVOICE_UPDATE_FEED; else process.env.WE_INVOICE_UPDATE_FEED = previousFeed;
  rmSync(userData, { recursive: true, force: true });
});
afterEach(() => { globalThis.fetch = originalFetch; vi.restoreAllMocks(); });

describe('checksum of an update download', () => {
  const mac = process.platform === 'darwin';
  const supported = mac || process.platform === 'win32';
  const file = mac ? `WE-Invoice-0.2.0-mac-${process.arch}.dmg` : 'WE-Invoice-0.2.0-win-x64.exe';
  const ymlName = mac ? 'latest-mac.yml' : 'latest.yml';
  const body = Buffer.from('0123456789');
  const sha = (data) => createHash('sha512').update(data).digest('base64');
  const url = (name) => `https://files.test/${name}`;
  const release = (withSums) => ({
    tag_name: 'v0.2.0',
    assets: [{ id: 1, name: file, size: body.length, browser_download_url: url('file') }]
      .concat(withSums ? [{ id: 2, name: ymlName, size: 100, browser_download_url: url('yml') }] : [])
  });
  // Serves the feed, the checksum file and the big file; the calls are recorded in order.
  function serve({ withSums = true, yml }) {
    const calls = [];
    globalThis.fetch = vi.fn(async (u) => {
      calls.push(u);
      if (u === FEED) return { ok: true, status: 200, json: async () => release(withSums) };
      if (u === url('yml')) {
        if (yml.offline) throw new TypeError('fetch failed');
        return { ok: yml.status === 200, status: yml.status, text: async () => yml.text };
      }
      return { ok: true, status: 200, headers: { get: () => String(body.length) }, body: (async function* () { yield body; })() };
    });
    return calls;
  }
  const sums = (hash) => `files:\n  - url: ${file}\n    sha512: ${hash}\n    size: ${body.length}\n`;
  const run = async (options) => {
    const calls = serve(options);
    await updater.check();
    return { calls, result: await updater.download() };
  };

  it.skipIf(!supported)('refuses a file when the checksum file cannot be fetched, and asks for it before the file', async () => {
    const { calls, result } = await run({ yml: { status: 404, text: '' } });
    expect(result).toEqual({ ok: false, error: 'checksum_unavailable' });
    expect(calls).not.toContain(url('file'));
    expect((await run({ yml: { offline: true } })).result).toEqual({ ok: false, error: 'checksum_unavailable' });
  });

  it.skipIf(!supported)('refuses a file the checksum file does not list', async () => {
    const { result } = await run({ yml: { status: 200, text: 'files:\n  - url: other.zip\n    sha512: abc\n' } });
    expect(result).toEqual({ ok: false, error: 'checksum_unavailable' });
  });

  it.skipIf(!supported)('refuses a file with the wrong checksum', async () => {
    const { result } = await run({ yml: { status: 200, text: sums(sha('other')) } });
    expect(result).toEqual({ ok: false, error: 'checksum_mismatch' });
  });

  it.skipIf(!supported)('accepts a file with the right checksum, read before the file', async () => {
    const { calls, result } = await run({ yml: { status: 200, text: sums(sha(body)) } });
    expect(result).toMatchObject({ ok: true, verified: true });
    expect(calls.indexOf(url('yml'))).toBeLessThan(calls.indexOf(url('file')));
  });

  it.skipIf(!supported)('still takes a release that carries no checksum file', async () => {
    const { result } = await run({ withSums: false, yml: { status: 404, text: '' } });
    expect(result).toMatchObject({ ok: true, verified: false });
  });
});
