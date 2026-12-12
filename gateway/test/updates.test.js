import { describe, it, expect, afterEach } from 'vitest';
import { createTestApp } from './helpers.js';

const GITHUB = 'https://api.github.com';
const LATEST = '/repos/JaffarSk24/E-uctovnik/releases/latest';
const REPO_PATH = '/repos/JaffarSk24/E-uctovnik';
const AUTH = { authorization: 'Bearer test-token' };
const SIGNED = 'https://release-assets.example.com/signed?token=abc';
const RELEASE = {
  tag_name: 'v0.2.0', name: 'E-uctovnik 0.2.0', body: 'Notes', html_url: 'https://github.com/JaffarSk24/E-uctovnik/releases/tag/v0.2.0', draft: false,
  assets: [
    { id: 101, name: 'E-uctovnik-0.2.0-mac-arm64.zip', size: 150000000, url: `${GITHUB}/secret-api-url`, browser_download_url: 'https://github.com/private/zip' },
    { id: 102, name: 'latest-mac.yml', size: 500, browser_download_url: 'https://github.com/private/yml' }
  ]
};
const env = { UPDATE_GITHUB_TOKEN: 'test-token', UPDATE_GITHUB_REPO: 'JaffarSk24/E-uctovnik' };
let ctx;
afterEach(async () => { if (ctx) await ctx.app.close(); ctx = null; });
const get = (url) => ctx.app.inject({ method: 'GET', url });

describe('update feed: latest release', () => {
  it('answers the shape of the updater with download links back at the gateway', async () => {
    ctx = await createTestApp({ env });
    ctx.pool(GITHUB).intercept({ path: LATEST, headers: AUTH }).reply(200, RELEASE);
    const res = await get('/v1/updates/e-uctovnik/latest');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      tag_name: 'v0.2.0', name: 'E-uctovnik 0.2.0', body: 'Notes', html_url: RELEASE.html_url,
      assets: [
        { id: 101, name: 'E-uctovnik-0.2.0-mac-arm64.zip', size: 150000000, browser_download_url: 'https://api.test/v1/updates/e-uctovnik/asset/101' },
        { id: 102, name: 'latest-mac.yml', size: 500, browser_download_url: 'https://api.test/v1/updates/e-uctovnik/asset/102' }
      ]
    });
    expect(res.body).not.toContain('test-token');
    expect(res.body).not.toContain('secret-api-url');
  });

  it('caches the release, so the second answer needs no GitHub request', async () => {
    ctx = await createTestApp({ env });
    ctx.pool(GITHUB).intercept({ path: LATEST }).reply(200, RELEASE).times(1);
    expect((await get('/v1/updates/e-uctovnik/latest')).statusCode).toBe(200);
    expect((await get('/v1/updates/e-uctovnik/latest')).statusCode).toBe(200);
  });

  it('answers 404 when the repository has no release, so the app says "no releases"', async () => {
    ctx = await createTestApp({ env });
    const github = ctx.pool(GITHUB);
    github.intercept({ path: LATEST }).reply(404, { message: 'Not Found' });
    github.intercept({ path: REPO_PATH, headers: AUTH }).reply(200, { full_name: 'JaffarSk24/E-uctovnik' });
    const res = await get('/v1/updates/e-uctovnik/latest');
    expect(res.statusCode).toBe(404);
    expect((await get('/v1/health')).json().updateFeed).toBe('unknown');
  });

  it('takes a token that cannot see the repository for an expired one, not for "no releases"', async () => {
    ctx = await createTestApp({ env });
    const github = ctx.pool(GITHUB);
    github.intercept({ path: LATEST }).reply(404, { message: 'Not Found' });
    github.intercept({ path: REPO_PATH }).reply(404, { message: 'Not Found' });
    expect((await get('/v1/updates/e-uctovnik/latest')).statusCode).toBe(502);
    const health = (await get('/v1/health')).json();
    expect(health.updateFeed).toBe('token_expired');
    expect(health.status).toBe('degraded');
  });

  it('answers 503 without a token and never calls GitHub', async () => {
    ctx = await createTestApp();
    const res = await get('/v1/updates/e-uctovnik/latest');
    expect(res.statusCode).toBe(503);
    expect(res.json().error.code).toBe('NOT_CONFIGURED');
    expect((await get('/v1/health')).json().updateFeed).toBe('not_configured');
  });

  it('names no repository by itself: a token without UPDATE_GITHUB_REPO is not configured', async () => {
    ctx = await createTestApp({ env: { UPDATE_GITHUB_TOKEN: 'test-token' } });
    const res = await get('/v1/updates/e-uctovnik/latest');
    expect(res.statusCode).toBe(503);
    expect(res.json().error.code).toBe('NOT_CONFIGURED');
    expect((await get('/v1/updates/e-uctovnik/asset/101')).statusCode).toBe(503);
    expect((await get('/v1/health')).json().updateFeed).toBe('not_configured');
  });

  it('reports an expired token as 502 and in the health check', async () => {
    ctx = await createTestApp({ env });
    expect((await get('/v1/health')).json().updateFeed).toBe('unknown');
    ctx.pool(GITHUB).intercept({ path: LATEST }).reply(401, { message: 'Bad credentials' });
    const res = await get('/v1/updates/e-uctovnik/latest');
    expect(res.statusCode).toBe(502);
    const health = (await get('/v1/health')).json();
    expect(health.updateFeed).toBe('token_expired');
    expect(health.status).toBe('degraded');
  });

  it('does not take a used-up GitHub quota for an expired token', async () => {
    ctx = await createTestApp({ env });
    ctx.pool(GITHUB).intercept({ path: LATEST }).reply(403, { message: 'rate limit' }, { headers: { 'x-ratelimit-remaining': '0' } });
    expect((await get('/v1/updates/e-uctovnik/latest')).statusCode).toBe(502);
    expect((await get('/v1/health')).json().updateFeed).toBe('unknown');
  });

  it('does not take the secondary rate limit of GitHub for an expired token', async () => {
    ctx = await createTestApp({ env });
    ctx.pool(GITHUB).intercept({ path: LATEST }).reply(403, { message: 'secondary rate limit' }, { headers: { 'retry-after': '60', 'x-ratelimit-remaining': '4000' } });
    expect((await get('/v1/updates/e-uctovnik/latest')).statusCode).toBe(502);
    expect((await get('/v1/health')).json().updateFeed).toBe('unknown');
  });

  it('shows ok in the health check after a good answer', async () => {
    ctx = await createTestApp({ env });
    ctx.pool(GITHUB).intercept({ path: LATEST }).reply(200, RELEASE);
    await get('/v1/updates/e-uctovnik/latest');
    expect((await get('/v1/health')).json()).toMatchObject({ status: 'ok', updateFeed: 'ok' });
  });
});

describe('update feed: asset download', () => {
  it('redirects to the signed URL, asking GitHub with the token and the octet-stream type', async () => {
    ctx = await createTestApp({ env });
    const github = ctx.pool(GITHUB);
    github.intercept({ path: '/repos/JaffarSk24/E-uctovnik/releases/assets/101', headers: { ...AUTH, accept: 'application/octet-stream' } }).reply(302, '', { headers: { location: SIGNED } });
    const res = await get('/v1/updates/e-uctovnik/asset/101');
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe(SIGNED);
  });

  it('serves a file of the release that was latest when the download began', async () => {
    ctx = await createTestApp({ env });
    ctx.pool(GITHUB).intercept({ path: '/repos/JaffarSk24/E-uctovnik/releases/assets/55', headers: AUTH }).reply(302, '', { headers: { location: SIGNED } });
    const res = await get('/v1/updates/e-uctovnik/asset/55');
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe(SIGNED);
  });

  it('answers 404 for a file that is not in the repository and takes only numeric ids', async () => {
    ctx = await createTestApp({ env });
    ctx.pool(GITHUB).intercept({ path: '/repos/JaffarSk24/E-uctovnik/releases/assets/999' }).reply(404, { message: 'Not Found' });
    expect((await get('/v1/updates/e-uctovnik/asset/999')).statusCode).toBe(404);
    expect((await get('/v1/updates/e-uctovnik/asset/1%2F..%2Fx')).statusCode).toBe(400);
    expect((await get('/v1/updates/e-uctovnik/asset/abc')).statusCode).toBe(400);
  });

  it('does not follow a redirect to anything but https', async () => {
    ctx = await createTestApp({ env });
    const github = ctx.pool(GITHUB);
    github.intercept({ path: '/repos/JaffarSk24/E-uctovnik/releases/assets/101' }).reply(302, '', { headers: { location: 'http://plain.example/x' } });
    expect((await get('/v1/updates/e-uctovnik/asset/101')).statusCode).toBe(502);
  });

  it('answers 503 without a token', async () => {
    ctx = await createTestApp();
    expect((await get('/v1/updates/e-uctovnik/asset/101')).statusCode).toBe(503);
  });
});
