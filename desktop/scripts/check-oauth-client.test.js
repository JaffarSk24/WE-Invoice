import { describe, it, expect } from 'vitest';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const hook = require('./check-oauth-client.cjs');
const { checkOauthClient, EXPECTED_CLIENT_SHA256 } = hook;
const sha = (s) => createHash('sha256').update(s).digest('hex');
// fileURLToPath, not URL.pathname: a folder name with a space would stay %20.
const SCRIPT = fileURLToPath(new URL('./check-oauth-client.cjs', import.meta.url));

function dirWith(content) {
  const dir = mkdtempSync(join(tmpdir(), 'oauth-'));
  if (content !== undefined) writeFileSync(join(dir, 'oauth-credentials.json'), typeof content === 'string' ? content : JSON.stringify(content));
  return dir;
}
const fileIn = (dir) => join(dir, 'oauth-credentials.json');

describe('checkOauthClient', () => {
  const expected = sha('released.apps.example');

  it('passes the client whose hash the releases carry', () => {
    expect(checkOauthClient(fileIn(dirWith({ clientId: 'released.apps.example', clientSecret: 's' })), { expected })).toEqual({ ok: true });
  });

  it('refuses another client, so a build never signs its users out of Google', () => {
    const res = checkOauthClient(fileIn(dirWith({ clientId: 'other.apps.example', clientSecret: 's' })), { expected });
    expect(res.ok).toBe(false);
    expect(res.reason).toMatch(/another OAuth client/);
  });

  it('refuses a missing file, broken JSON and a file without the client or its secret', () => {
    expect(checkOauthClient(fileIn(dirWith()), { expected }).ok).toBe(false);
    expect(checkOauthClient(fileIn(dirWith('{')), { expected }).ok).toBe(false);
    expect(checkOauthClient(fileIn(dirWith({ clientSecret: 's' })), { expected }).ok).toBe(false);
    expect(checkOauthClient(fileIn(dirWith({ clientId: 'released.apps.example' })), { expected }).ok).toBe(false);
  });

  it('lets a build without Google sign-in through only when it has no client file at all', () => {
    expect(checkOauthClient(fileIn(dirWith()), { withoutGoogle: true }).ok).toBe(true);
    expect(checkOauthClient(fileIn(dirWith({ clientId: 'other.apps.example', clientSecret: 's' })), { withoutGoogle: true }).ok).toBe(false);
  });

  it('keeps only a hash of the client in the code', () => {
    expect(EXPECTED_CLIENT_SHA256).toMatch(/^[0-9a-f]{64}$/);
    expect(readFileSync(SCRIPT, 'utf8')).not.toMatch(/apps\.googleusercontent\.com/);
  });
});

describe('the beforePack hook', () => {
  it('stops electron-builder on another client in the project folder', async () => {
    const dir = dirWith({ clientId: 'other.apps.example', clientSecret: 's' });
    await expect(hook({ packager: { projectDir: dir } })).rejects.toThrow(/OAuth client check failed/);
    expect(hook.default).toBe(hook);
  });

  it('runs on every way of building, as electron-builder calls it before it packs', () => {
    const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
    expect(pkg.build.beforePack).toBe('./desktop/scripts/check-oauth-client.cjs');
    expect(pkg.build.files).toContain('!desktop/scripts/**');
  });

  it('is the check of the release workflow, and only the Windows install check builds without Google', () => {
    expect(readFileSync('.github/workflows/release.yml', 'utf8')).toMatch(/node desktop\/scripts\/check-oauth-client\.cjs/);
    expect(readFileSync('.github/workflows/release.yml', 'utf8')).not.toMatch(/WE_BUILD_WITHOUT_GOOGLE/);
    expect(readFileSync('.github/workflows/windows-install.yml', 'utf8')).toMatch(/WE_BUILD_WITHOUT_GOOGLE: '1'/);
  });
});

describe('the command line', () => {
  const run = (dir, env = {}) => spawnSync(process.execPath, [SCRIPT], { cwd: dir, encoding: 'utf8', env: { ...process.env, WE_BUILD_WITHOUT_GOOGLE: '', ...env } });

  it('exits with 1 on another client and on a missing file, reading the file from the current folder', () => {
    const other = run(dirWith({ clientId: 'other.apps.example', clientSecret: 's' }));
    expect(other.status).toBe(1);
    expect(other.stderr).toMatch(/another OAuth client/);
    expect(run(dirWith()).status).toBe(1);
  });

  it('exits with 0 for a build without Google sign-in that has no client file', () => {
    expect(run(dirWith(), { WE_BUILD_WITHOUT_GOOGLE: '1' }).status).toBe(0);
  });
});
