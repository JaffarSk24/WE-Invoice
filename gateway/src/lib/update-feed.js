// The update feed of the private desktop program. The releases live in a
// private GitHub repository, so the app cannot read them itself; the gateway
// reads them with a read-only token that exists only in its environment and
// answers in the shape the app's updater already parses. The big files are
// not carried by the gateway: the asset route redirects to the short-lived
// signed URL GitHub hands out, and the app checks size and sha512 itself.
import { HttpError, notFound, upstreamUnavailable } from './errors.js';

const TTL = 10 * 60 * 1000;
export const FEED_PATH = '/v1/updates/e-uctovnik';

export function createUpdateFeed({ config, upstream, cache }) {
  const u = config.updates;
  let state = u.githubToken && u.repo ? 'unknown' : 'not_configured';

  const headers = (accept) => ({
    authorization: `Bearer ${u.githubToken}`,
    accept,
    'x-github-api-version': '2022-11-28',
    'user-agent': 'WE-Invoice-Gateway'
  });

  // 401 is a revoked or expired token; a 403 with an empty quota or with a
  // retry-after (the secondary limit) is only a rate limit and says nothing
  // about the token.
  function failed(response) {
    const limited = response.headers.get('x-ratelimit-remaining') === '0' || response.headers.get('retry-after') !== null;
    const expired = response.status === 401 || (response.status === 403 && !limited);
    if (expired) state = 'token_expired';
    return upstreamUnavailable(`github answered ${response.status}`);
  }

  function requireToken() {
    if (!u.githubToken || !u.repo) throw new HttpError(503, 'NOT_CONFIGURED', 'Update feed is not configured');
  }

  // GitHub answers 404, not 401, for a private repository the token cannot
  // see. So a 404 for the release means "no release yet" only when the
  // repository itself can be read.
  async function missingRelease() {
    const response = await upstream.send('github', `${u.apiUrl}/repos/${u.repo}`, { headers: headers('application/vnd.github+json') });
    if (response.status === 404) {
      state = 'token_expired';
      return upstreamUnavailable('github answered 404 for the repository');
    }
    return response.ok ? notFound('No release') : failed(response);
  }

  async function loadLatest() {
    const response = await upstream.send('github', `${u.apiUrl}/repos/${u.repo}/releases/latest`, { headers: headers('application/vnd.github+json') });
    if (response.status === 404) throw await missingRelease();
    if (!response.ok) throw failed(response);
    let release;
    try {
      release = await response.json();
    } catch (e) {
      throw upstreamUnavailable('github answered with invalid JSON');
    }
    state = 'ok';
    return {
      tag_name: String(release.tag_name || ''),
      name: String(release.name || ''),
      body: String(release.body || ''),
      html_url: String(release.html_url || ''),
      assets: (release.assets || []).map(a => ({
        id: a.id,
        name: String(a.name || ''),
        size: Number(a.size) || 0,
        browser_download_url: `${config.publicUrl}${FEED_PATH}/asset/${a.id}`
      }))
    };
  }

  async function latest() {
    requireToken();
    return cache.remember('updates:e-uctovnik:latest', TTL, loadLatest);
  }

  // The signed download URL of one asset. Any id is passed on: the API path
  // is tied to the one repository, and a download that began before a new
  // release was published must still find its files (and the checksums).
  async function assetUrl(id) {
    requireToken();
    const response = await upstream.send('github', `${u.apiUrl}/repos/${u.repo}/releases/assets/${id}`, { headers: headers('application/octet-stream') });
    if (response.status === 404) throw notFound('No such asset');
    const location = response.headers.get('location');
    if (response.status !== 302 || !location || !location.startsWith('https://')) throw failed(response);
    return location;
  }

  return { latest, assetUrl, status: () => state };
}

