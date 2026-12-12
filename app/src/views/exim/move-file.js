// The move file (.wemove): every live company of this installation in one
// archive, to carry the books over to another program or another computer.
// This module gathers what the core's buildMoveArchive packs: each
// company's data root from the store, the attachment files (from this
// device, else from Drive) and the Peppol archive (only in Drive), and
// lists what could not be taken instead of failing. With a password the
// whole ZIP is sealed with the backup's crypto (PBKDF2-SHA256, AES-GCM
// 256) behind one header line; the header is bound to the ciphertext, so
// a changed header is refused like a changed byte.
import { CoreError, buildMoveArchive, readMoveArchive, isSealedMove, MOVE_SEAL_HEADER, SCHEMA_VERSION } from '@we-invoice/core';
import { deriveKek, seal, open, randomBytes, toBase64, fromBase64, ITERATIONS, KDF, MIN_PASSWORD } from '../../sync/crypto.js';
import { keptAttachments } from '../../sync/attachments/retention.js';
import { getFile } from '../purchase/file-store.js';
import { createArchive } from '../../peppol/archive.js';
import { localStamp } from './export-run.js';
import { APP_VERSION } from '../../config.js';

const utf8 = new TextEncoder();
const MAX_HEADER = 1024;

/** Local time with its offset, "2026-12-20T18:04:11+01:00". */
export function localTimeWithOffset(now = new Date()) {
  const stamp = localStamp(now);
  const minutes = Math.round((Date.parse(`${stamp}Z`) - Math.floor(now.getTime() / 1000) * 1000) / 60000);
  const sign = minutes < 0 ? '-' : '+';
  const abs = Math.abs(minutes);
  return `${stamp}${sign}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`;
}

/** The default file name: presun-dd-mm-YYYY.wemove, the local date. */
export function moveFileName(now = new Date()) {
  const [y, m, d] = localStamp(now).slice(0, 10).split('-');
  return `presun-${d}-${m}-${y}.wemove`;
}

async function companyRoots(store) {
  const roots = [];
  for (const entry of store.companies()) {
    const data = await store.companyData(entry.id);
    if (!data) throw new CoreError('MOVE_COMPANY_UNREADABLE', `the data of company ${entry.id} cannot be read`, { name: entry.name || '' });
    roots.push(data);
  }
  return roots;
}

// Attachments: the ones the sync keeps for the company's documents. A
// received e-invoice keeps its attachments next to the Peppol archive.
async function gatherFiles(data, deps, out) {
  const peppolIn = new Map();
  for (const doc of data.documents || []) {
    if (doc && doc.peppol && doc.peppol.direction === 'IN') (doc.attachments || []).forEach(a => peppolIn.set(a.id, a));
  }
  for (const id of keptAttachments(data).keys()) {
    let file = null;
    try {
      file = await deps.getFile(id);
      if (!file && peppolIn.has(id)) {
        const bytes = await deps.archive.readAttachment(data.companyId, id, peppolIn.get(id).name);
        if (bytes) file = { name: peppolIn.get(id).name, type: peppolIn.get(id).mime || '', bytes };
      }
    } catch (e) {
      console.warn(`Move: attachment ${id} could not be taken`, e);
    }
    if (file && file.bytes) out.files.push({ companyId: data.companyId, id, name: file.name || '', type: file.type || '', pages: file.pages || null, bytes: new Uint8Array(file.bytes) });
    else out.missing.push({ companyId: data.companyId, kind: 'file', key: id, reason: 'unavailable' });
  }
}

const reasonOf = (e) => (e && e.code === 'PEPPOL_ARCHIVE_UNAVAILABLE' ? 'drive_unreachable' : 'unreadable');

async function gatherArchive(data, deps, out) {
  for (const doc of data.documents || []) {
    const p = doc && doc.peppol;
    if (!p || (!p.xmlFileId && !p.pdfFileId)) continue;
    const take = async (key, kind) => {
      try {
        const value = kind === 'xml' ? await deps.archive.readXml(data.companyId, key) : await deps.archive.readPdf(data.companyId, key);
        if (value) return typeof value === 'string' ? utf8.encode(value) : new Uint8Array(value);
        out.missing.push({ companyId: data.companyId, kind: 'archive', key: `${key}.${kind}`, reason: 'not_found' });
      } catch (e) {
        console.warn(`Move: archive ${key}.${kind} could not be taken`, e);
        out.missing.push({ companyId: data.companyId, kind: 'archive', key: `${key}.${kind}`, reason: reasonOf(e) });
      }
      return null;
    };
    const xml = p.xmlFileId ? await take(p.xmlFileId, 'xml') : null;
    const pdf = p.pdfFileId ? await take(p.pdfFileId, 'pdf') : null;
    if (p.pdfFileId && p.pdfFileId !== p.xmlFileId) {
      if (xml) out.archive.push({ companyId: data.companyId, key: p.xmlFileId, xml });
      if (pdf) out.archive.push({ companyId: data.companyId, key: p.pdfFileId, pdf });
    } else if (xml || pdf) out.archive.push({ companyId: data.companyId, key: p.xmlFileId || p.pdfFileId, xml, pdf });
  }
}

/**
 * Gathers every live company and packs the archive.
 * @param {object} store
 * @param {{password?: string|null, onProgress?: Function, now?: Date, deps?: object}} [options]
 * @returns {Promise<{bytes: Uint8Array, missing: object[], companies: number}>}
 */
export async function exportMoveFile(store, { password = null, onProgress = () => {}, now = new Date(), deps = {} } = {}) {
  if (password && password.length < MIN_PASSWORD) throw new CoreError('BACKUP_PASSWORD_SHORT', 'password too short');
  const use = { getFile, archive: deps.archive || createArchive(), ...deps };
  const roots = await companyRoots(store);
  const out = { files: [], archive: [], missing: [] };
  for (const [n, data] of roots.entries()) {
    onProgress({ step: 'company', done: n, total: roots.length, name: (data.company && data.company.name) || '' });
    await gatherFiles(data, use, out);
    await gatherArchive(data, use, out);
  }
  onProgress({ step: 'pack', done: roots.length, total: roots.length });
  const zip = await buildMoveArchive({ workspace: store.workspace, companies: roots, ...out }, {
    now: localTimeWithOffset(now), time: localStamp(now), schemaVersion: SCHEMA_VERSION,
    app: { name: 'WE Invoice', version: APP_VERSION, platform: (typeof navigator !== 'undefined' && navigator.platform) || '' }
  });
  const bytes = password ? await sealMoveArchive(zip, password) : zip;
  return { bytes, missing: out.missing, companies: roots.length };
}

/** The archive sealed with a password: "WEMOVE-ENC 1 {kdf, iterations, salt}\n" and the ciphertext. */
export async function sealMoveArchive(bytes, password, { iterations = ITERATIONS } = {}) {
  if (!password || password.length < MIN_PASSWORD) throw new CoreError('BACKUP_PASSWORD_SHORT', 'password too short');
  const salt = randomBytes(16);
  const header = utf8.encode(`${MOVE_SEAL_HEADER} 1 ${JSON.stringify({ kdf: KDF, iterations, salt: toBase64(salt) })}\n`);
  const sealed = await seal(await deriveKek(password, salt, iterations), bytes, header);
  const out = new Uint8Array(header.length + sealed.length);
  out.set(header, 0);
  out.set(sealed, header.length);
  return out;
}

async function unseal(bytes, password) {
  if (!password) throw new CoreError('MOVE_PASSWORD_REQUIRED', 'the move file is sealed');
  const end = bytes.subarray(0, MAX_HEADER).indexOf(10);
  const line = end > 0 ? new TextDecoder().decode(bytes.subarray(0, end)) : '';
  const m = /^WEMOVE-ENC 1 (\{.*\})$/.exec(line);
  let head;
  try { head = m && JSON.parse(m[1]); } catch { head = null; }
  if (!head || head.kdf !== KDF || !Number.isInteger(head.iterations) || typeof head.salt !== 'string') throw new CoreError('MOVE_DAMAGED', 'the seal header is not readable');
  try {
    return await open(await deriveKek(password, fromBase64(head.salt), head.iterations), bytes.subarray(end + 1), bytes.subarray(0, end + 1));
  } catch (e) {
    console.warn('Move file could not be opened', e);
    throw new CoreError('MOVE_PASSWORD_WRONG', 'wrong password or damaged file');
  }
}

/**
 * Opens a move file (with its password when sealed) and checks it whole.
 * @param {Uint8Array} bytes
 * @param {string|null} password
 * @param {{schemaVersion?: number, knownCollections?: string[]}} [ctx]  what the reading program knows
 */
export async function openMoveFile(bytes, password = null, ctx = {}) {
  const plain = isSealedMove(bytes) ? await unseal(bytes, password) : bytes;
  return readMoveArchive(plain, { schemaVersion: SCHEMA_VERSION, ...ctx });
}
