// The move archive: every live company of an installation in one ZIP file
// (.wemove), to carry the books over to another program or another
// computer. Inside: the company list, each company's data root without its
// secrets, the attachment files with their page text, the Peppol archive in
// clear, and a manifest with the format and schema versions, the counts,
// the files that could not be taken and a SHA-256 of every entry, so the
// reader can refuse a file changed on the way before anything is written.
// Pure: the app gathers the data and the files and seals the bytes with a
// password; secrets, sync keys, tokens and device settings never get here.
import { CoreError } from '../errors.js';
import { COLLECTIONS } from '../schema/entities/workspace.js';
import { buildZip } from './zip.js';

export const MOVE_FORMAT = 'we-move';
export const MOVE_VERSION = 1;
export const MOVE_EXTENSION = '.wemove';
/** First bytes of a password sealed archive: "WEMOVE-ENC 1 {header}\n" then the ciphertext. */
export const MOVE_SEAL_HEADER = 'WEMOVE-ENC';
/** What an archive never carries, as the manifest names it. */
export const MOVE_EXCLUDED = Object.freeze(['company.secrets', 'keychain', 'sync-state', 'sync-keys', 'prefs', 'backups']);
/** No ZIP64: one archive stays well under 4 GB. */
export const MOVE_MAX_BYTES = 3.5 * 1024 ** 3;

const SAFE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const ARCHIVE_KEY = /^(\d{4})\/([A-Za-z0-9][A-Za-z0-9._-]{0,127})$/;

/** Whether an id can be a name inside the archive (no folders, no "..", no odd characters). */
export function safeMoveId(id) {
  return typeof id === 'string' && SAFE.test(id) && !id.includes('..');
}

/** The parts of a Peppol archive key "YYYY/docId", or null when it is not one. */
export function moveArchiveKey(key) {
  const m = ARCHIVE_KEY.exec(String(key || ''));
  return m && !m[2].includes('..') ? { year: m[1], docId: m[2] } : null;
}

export const movePaths = Object.freeze({
  manifest: 'manifest.json',
  workspace: 'workspace.json',
  data: (companyId) => `companies/${companyId}/data.json`,
  file: (companyId, id) => `companies/${companyId}/files/${id}`,
  fileMeta: (companyId, id) => `companies/${companyId}/files/${id}.json`,
  archive: (companyId, key, ext) => `companies/${companyId}/archive/${key}.${ext}`
});

/** A copy of a company data root without the company's secrets (API keys, SMTP passwords). */
export function stripSecrets(companyData) {
  const company = { ...((companyData && companyData.company) || {}) };
  delete company.secrets;
  return { ...companyData, company };
}

/** SHA-256 of bytes as lower case hex (WebCrypto, in browsers and Node alike). */
export async function sha256Hex(bytes) {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
}

// The company list only: no Drive folder ids, no sync key header, no
// device settings, no deleted companies.
function workspaceOf(workspace, ids) {
  const companies = ((workspace && workspace.companies) || [])
    .filter(c => c && !c.deleted && ids.has(c.id))
    .map(c => ({ id: c.id, name: c.name || '', ...(c.updatedAt ? { updatedAt: c.updatedAt } : {}) }));
  const active = workspace && ids.has(workspace.activeCompanyId) ? workspace.activeCompanyId : null;
  return { schemaVersion: (workspace && workspace.schemaVersion) || 1, workspaceId: (workspace && workspace.workspaceId) || null, companies, activeCompanyId: active };
}

const listsOf = (data) => Object.entries(data || {}).filter(([, v]) => Array.isArray(v));

// Which collections the archive holds and the lowest schema version that
// knows each: the invoicing ones are there since 1, any other one since the
// version of the company that carries it, unless the caller says better.
function collectionVersions(companies, given) {
  const out = {};
  for (const data of companies) {
    for (const [name] of listsOf(data)) {
      const version = (given && given[name]) || (COLLECTIONS.includes(name) ? 1 : data.schemaVersion || 1);
      out[name] = Math.max(out[name] || 0, version);
    }
  }
  return out;
}

function summaryOf(data, files, archive, missing) {
  const counts = {};
  let tombstones = 0;
  for (const [name, list] of listsOf(data)) {
    counts[name] = list.filter(r => !(r && r.deleted)).length;
    tombstones += list.length - counts[name];
  }
  const c = data.company || {};
  return {
    id: data.companyId, name: c.name || '', ico: c.ico || '', dic: c.dic || '', icDph: c.icDph || '',
    schemaVersion: data.schemaVersion, counts, tombstones, files, archive, missing
  };
}

function badKey(what, value) {
  return new CoreError('MOVE_BAD_KEY', `${what} cannot be a name in the archive: ${value}`);
}

/**
 * @param {{workspace: object, companies: object[], files?: object[], archive?: object[], missing?: object[]}} input
 *   companies: data roots; files: [{companyId, id, name, type, pages, bytes}];
 *   archive: [{companyId, key: 'YYYY/docId', xml?: Uint8Array, pdf?: Uint8Array}] (a received
 *   document may have its provider's PDF archived under a key of its own);
 *   missing: [{companyId, kind: 'file'|'archive', key, reason}]
 * @param {{now: string, app?: object, time?: string, schemaVersion?: number, collections?: object, maxBytes?: number}} ctx
 *   now: local time with offset; schemaVersion: the data root version this build writes; time: local "YYYY-MM-DDTHH:MM:SS" for the ZIP entries
 * @returns {Promise<Uint8Array>} the ZIP
 */
export async function buildMoveArchive({ workspace, companies, files = [], archive = [], missing = [] }, ctx) {
  const roots = (companies || []).filter(d => d && d.companyId && !(d.company && d.company.deleted));
  const ids = new Set(roots.map(d => d.companyId));
  roots.forEach(d => { if (!safeMoveId(d.companyId)) throw badKey('company id', d.companyId); });
  const entries = [];
  const add = (name, data) => entries.push({ name, data: typeof data === 'string' ? new TextEncoder().encode(data) : data });
  add(movePaths.workspace, JSON.stringify(workspaceOf(workspace, ids)));
  const perCompany = new Map(roots.map(d => [d.companyId, { files: 0, archive: 0, missing: [] }]));
  for (const data of roots) add(movePaths.data(data.companyId), JSON.stringify(stripSecrets(data)));
  for (const f of files) {
    if (!perCompany.has(f.companyId)) continue;
    if (!safeMoveId(f.id)) throw badKey('attachment id', f.id);
    add(movePaths.file(f.companyId, f.id), f.bytes);
    add(movePaths.fileMeta(f.companyId, f.id), JSON.stringify({ name: f.name || '', type: f.type || '', pages: f.pages || null }));
    perCompany.get(f.companyId).files++;
  }
  for (const a of archive) {
    if (!perCompany.has(a.companyId)) continue;
    if (!moveArchiveKey(a.key)) throw badKey('archive key', a.key);
    if (!a.xml && !a.pdf) continue;
    if (a.xml) add(movePaths.archive(a.companyId, a.key, 'xml'), a.xml);
    if (a.pdf) add(movePaths.archive(a.companyId, a.key, 'pdf'), a.pdf);
    perCompany.get(a.companyId).archive++;
  }
  for (const m of missing) {
    if (perCompany.has(m.companyId)) perCompany.get(m.companyId).missing.push({ kind: m.kind, key: m.key, reason: m.reason || 'unavailable' });
  }
  const total = entries.reduce((n, e) => n + e.data.length, 0);
  if (total > (ctx.maxBytes || MOVE_MAX_BYTES)) throw new CoreError('MOVE_TOO_LARGE', `the archive would hold ${total} bytes`);
  const hashed = {};
  for (const e of entries) hashed[e.name] = { size: e.data.length, sha256: await sha256Hex(e.data) };
  const manifest = {
    format: MOVE_FORMAT,
    version: MOVE_VERSION,
    createdAt: ctx.now,
    app: ctx.app || { name: 'WE Invoice' },
    schemaVersion: ctx.schemaVersion || Math.max(1, ...roots.map(d => d.schemaVersion || 1)),
    collections: collectionVersions(roots, ctx.collections),
    companies: roots.map(d => { const p = perCompany.get(d.companyId); return summaryOf(d, p.files, p.archive, p.missing); }),
    entries: hashed,
    excluded: [...MOVE_EXCLUDED]
  };
  return buildZip([{ name: movePaths.manifest, data: JSON.stringify(manifest, null, 1) }, ...entries], { time: ctx.time });
}
