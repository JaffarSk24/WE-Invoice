// Reading a move archive (.wemove) written by buildMoveArchive. Nothing is
// written anywhere: the file is checked whole and returned, and the
// program that imports it decides what to do with each company. Refused
// before any of it is returned: a foreign or newer format, a schema or a
// collection this program does not know yet (it must be updated first), a
// single changed or missing byte (every entry has its SHA-256 in the
// manifest, and nothing outside the manifest is accepted), a company data
// root that is not whole, and company secrets that should never be there.
import { CoreError } from '../errors.js';
import { COLLECTIONS } from '../schema/entities/workspace.js';
import { readZip, isZip } from './zip.js';
import { MOVE_FORMAT, MOVE_VERSION, MOVE_SEAL_HEADER, movePaths, moveArchiveKey, safeMoveId, sha256Hex } from '../exports/move.js';

const damaged = (message) => new CoreError('MOVE_DAMAGED', message);
const SEAL = new TextEncoder().encode(`${MOVE_SEAL_HEADER} `);

/** Whether the bytes are a password sealed move archive (then they must be opened first). */
export function isSealedMove(bytes) {
  return bytes instanceof Uint8Array && bytes.length > SEAL.length && SEAL.every((b, i) => bytes[i] === b);
}

function json(bytes, what) {
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw damaged(`${what} is not JSON`);
  }
}

async function readEntries(bytes) {
  if (isSealedMove(bytes)) throw new CoreError('MOVE_SEALED', 'the archive is sealed with a password');
  if (!isZip(bytes)) throw new CoreError('MOVE_FORMAT_UNKNOWN', 'not a move archive');
  try {
    return await readZip(bytes);
  } catch (e) {
    throw damaged(e.message);
  }
}

function checkManifest(manifest, { schemaVersion, knownCollections }) {
  if (!manifest || typeof manifest !== 'object' || manifest.format !== MOVE_FORMAT) throw new CoreError('MOVE_FORMAT_UNKNOWN', 'not a move archive');
  if (!Number.isInteger(manifest.version) || manifest.version > MOVE_VERSION) throw new CoreError('MOVE_VERSION_NEWER', `move archive version ${manifest.version}`);
  if (!Array.isArray(manifest.companies) || !manifest.entries || typeof manifest.entries !== 'object') throw damaged('the manifest is not whole');
  const known = new Set(knownCollections || COLLECTIONS);
  const newer = [manifest.schemaVersion, ...manifest.companies.map(c => c && c.schemaVersion)].some(v => !Number.isInteger(v) || v > schemaVersion);
  const unknown = Object.entries(manifest.collections || {}).filter(([name, v]) => !known.has(name) || v > schemaVersion).map(([name]) => name);
  if (newer || unknown.length) {
    throw new CoreError('MOVE_SCHEMA_NEWER', `the archive needs schema ${manifest.schemaVersion}${unknown.length ? ` and ${unknown.join(', ')}` : ''}; this program knows ${schemaVersion}`, { collections: unknown });
  }
  manifest.companies.forEach(c => { if (!c || !safeMoveId(c.id)) throw damaged('a company has no usable id'); });
}

async function checkIntegrity(manifest, entries) {
  for (const [name, expected] of Object.entries(manifest.entries)) {
    const data = entries.get(name);
    if (!data) throw damaged(`${name} is missing`);
    if (!expected || data.length !== expected.size || (await sha256Hex(data)) !== expected.sha256) throw damaged(`${name} does not match its checksum`);
  }
  for (const name of entries.keys()) {
    if (name !== movePaths.manifest && !manifest.entries[name]) throw damaged(`${name} is not in the manifest`);
  }
}

function checkData(data, summary, collections) {
  if (!data || typeof data !== 'object' || data.companyId !== summary.id || !data.company || typeof data.company !== 'object') throw damaged(`the data of company ${summary.id} is not whole`);
  if (data.schemaVersion !== summary.schemaVersion) throw damaged(`the schema of company ${summary.id} does not match the manifest`);
  if (data.company.secrets !== undefined) throw new CoreError('MOVE_SECRETS_PRESENT', `company ${summary.id} carries secrets`);
  for (const name of collections) {
    if (data[name] === undefined) continue;
    if (!Array.isArray(data[name])) throw damaged(`${name} of company ${summary.id} is not a list`);
    if (data[name].some(r => !r || typeof r !== 'object' || !r.id)) throw damaged(`a record of ${name} of company ${summary.id} has no id`);
  }
}

// The files and the Peppol archive of one company, from the entry names.
function companyFiles(companyId, entries) {
  const prefix = `companies/${companyId}/`;
  const files = new Map();
  const archive = new Map();
  for (const [name, bytes] of entries) {
    if (!name.startsWith(prefix)) continue;
    const rest = name.slice(prefix.length);
    if (rest === 'data.json') continue;
    const file = /^files\/([^/]+?)(\.json)?$/.exec(rest);
    const peppol = /^archive\/(\d{4}\/[^/]+)\.(xml|pdf)$/.exec(rest);
    if (file && safeMoveId(file[1])) {
      const f = files.get(file[1]) || { id: file[1] };
      if (file[2]) Object.assign(f, json(bytes, name), { id: file[1] });
      else f.bytes = bytes;
      files.set(file[1], f);
    } else if (peppol && moveArchiveKey(peppol[1])) {
      const a = archive.get(peppol[1]) || { key: peppol[1], xml: null, pdf: null };
      a[peppol[2]] = bytes;
      archive.set(peppol[1], a);
    } else throw damaged(`${name} is not a known entry`);
  }
  for (const f of files.values()) if (!f.bytes) throw damaged(`file ${f.id} of company ${companyId} has no content`);
  return { files: [...files.values()].map(f => ({ id: f.id, name: f.name || '', type: f.type || '', pages: f.pages || null, bytes: f.bytes })), archive: [...archive.values()] };
}

/**
 * @param {Uint8Array} bytes  the archive (opened already when it was sealed)
 * @param {{schemaVersion: number, knownCollections?: string[]}} ctx  what this program reads
 * @returns {Promise<{manifest: object, workspace: object, companies: Array<{data: object, files: object[], archive: object[], missing: object[]}>}>}
 */
export async function readMoveArchive(bytes, ctx) {
  const entries = await readEntries(bytes);
  if (!entries.has(movePaths.manifest)) throw new CoreError('MOVE_FORMAT_UNKNOWN', 'the archive has no manifest');
  const manifest = json(entries.get(movePaths.manifest), 'the manifest');
  checkManifest(manifest, ctx);
  await checkIntegrity(manifest, entries);
  if (!entries.has(movePaths.workspace)) throw damaged('the company list is missing');
  const workspace = json(entries.get(movePaths.workspace), 'the company list');
  const collections = ctx.knownCollections || COLLECTIONS;
  const companies = manifest.companies.map(summary => {
    if (!entries.has(movePaths.data(summary.id))) throw damaged(`the data of company ${summary.id} is missing`);
    const data = json(entries.get(movePaths.data(summary.id)), `the data of company ${summary.id}`);
    checkData(data, summary, collections);
    return { data, ...companyFiles(summary.id, entries), missing: Array.isArray(summary.missing) ? summary.missing : [] };
  });
  const listed = new Set(manifest.companies.map(c => `companies/${c.id}/`));
  for (const name of entries.keys()) {
    if (name.startsWith('companies/') && ![...listed].some(p => name.startsWith(p))) throw damaged(`${name} belongs to no company of the manifest`);
  }
  return { manifest, workspace, companies };
}
