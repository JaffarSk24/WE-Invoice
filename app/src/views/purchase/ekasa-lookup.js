// The eKasa lookup of a receipt kept on its Inbox draft (inbox.ekasaLookup),
// so a receipt read while offline, or one eKasa does not know yet (the
// shop's register was offline), is asked again later instead of being
// forgotten. Pure helpers: the state of a lookup, its backoff, the compact
// recognition kept with the draft and a fingerprint that tells whether the
// user changed the draft since it was read.
import { mul, round, sum } from '@we-invoice/core';

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;
// 1 min, 5 min, 30 min, 2 h, 6 h, then once a day.
const STEPS = [1, 5, 30, 120, 360].map(m => m * MINUTE);
const NOT_FOUND_FOR = 7 * DAY;
const NETWORK_FOR = 30 * DAY;

// Errors worth asking again: no network, the gateway or eKasa down, too many
// requests, or a receipt eKasa does not know yet.
const TRANSIENT = new Set(['OFFLINE', 'UPSTREAM_UNAVAILABLE', 'RATE_LIMITED', 'TOO_MANY_REQUESTS', 'EKASA_RECEIPT_NOT_FOUND']);

export const isTransient = (code) => TRANSIENT.has(code);

const iso = (ms) => new Date(ms).toISOString();

/**
 * The state after a failed attempt.
 * @param {number} attempts  attempts made so far, this one included
 * @param {string} error  the error code of this attempt
 * @param {Date} now
 * @param {string} [since]  ISO time of the first attempt
 * @returns {{state: 'PENDING'|'NOT_FOUND'|'UNRESOLVABLE', nextAt: string|null, expired?: boolean}}
 */
export function nextAttempt(attempts, error, now, since = null) {
  if (!isTransient(error)) return { state: 'UNRESOLVABLE', nextAt: null };
  const age = since ? now.getTime() - new Date(since).getTime() : 0;
  if (error === 'EKASA_RECEIPT_NOT_FOUND' && age >= NOT_FOUND_FOR) return { state: 'NOT_FOUND', nextAt: null };
  // After a month without network the lookup stops; the row stays visible as waiting.
  if (error !== 'EKASA_RECEIPT_NOT_FOUND' && age >= NETWORK_FOR) return { state: 'PENDING', nextAt: null, expired: true };
  const delay = attempts >= 1 && attempts <= STEPS.length ? STEPS[attempts - 1] : DAY;
  return { state: 'PENDING', nextAt: iso(now.getTime() + delay) };
}

/** The key eKasa is asked by: the receipt id, or the printed data of an offline receipt. */
export function lookupKey(receipt) {
  if (!receipt) return null;
  if (receipt.kind === 'ONLINE' && receipt.receiptId) return { receiptId: receipt.receiptId };
  if (receipt.okp) {
    const { okp, cashRegisterCode = null, issueDate = null, issueTime = null, receiptNumber = null, amount = null } = receipt;
    return { okp, cashRegisterCode, issueDate, issueTime, receiptNumber, amount };
  }
  return null;
}

/**
 * The lookup written on a new draft.
 * @param {object|null} receipt  recognition.receipt
 * @param {{ok?: boolean, error?: string|null, asked?: boolean, now: Date}} outcome
 *   ok: eKasa answered; error: the code of a failed ask; asked: false when there was no way to ask (no transport)
 */
export function lookupOnIntake(receipt, { ok = false, error = null, asked = true, now }) {
  const key = lookupKey(receipt);
  if (!key) return null;
  const at = now.toISOString();
  const base = { key, attempts: asked ? 1 : 0, since: at, lastError: error, readAt: at };
  // An offline receipt carries no id; the gateway cannot look it up yet, so a person confirms the fields.
  if (!key.receiptId) return { ...base, attempts: 0, state: 'UNRESOLVABLE', nextAt: null };
  if (ok) return { ...base, state: 'DONE', nextAt: null };
  if (!asked) return { ...base, state: 'PENDING', nextAt: at };
  return { ...base, ...nextAttempt(1, error, now, at) };
}

function linesSummary(lines) {
  if (!Array.isArray(lines) || !lines.length) return { count: 0, gross: null };
  const gross = lines.every(l => l.priceType === 'GROSS' && l.unitPrice != null)
    ? round(sum(lines.map(l => mul(l.qty || '1', l.unitPrice))), 2) : null;
  return { count: lines.length, gross };
}

/** What is kept of a recognition on the draft: fields without lines, their sources and confidence, a summary of lines. */
export function compactRecognition(recognition) {
  if (!recognition) return null;
  const { lines, ...fields } = recognition.fields || {};
  const sources = { ...(recognition.sources || {}) };
  const fieldConfidence = { ...(recognition.fieldConfidence || {}) };
  delete sources.lines;
  delete fieldConfidence.lines;
  return { format: recognition.format, fields, sources, fieldConfidence, lines: linesSummary(lines), receipt: recognition.receipt || null };
}

/** The stored compact recognition back in the shape mergeRecognitions takes. */
export function storedRecognition(compact) {
  if (!compact) return null;
  return { format: compact.format, fields: { ...compact.fields }, sources: { ...compact.sources }, fieldConfidence: { ...compact.fieldConfidence }, warnings: [] };
}

// A short hash of a string (FNV-1a), enough to tell an edited draft.
function hash(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/** A fingerprint of what the user can change on a draft: any edit changes it, a lookup update does not. */
export function draftFingerprint(doc) {
  const s = doc.seller || {};
  const lines = (doc.lines || []).map(l => [l.name, l.qty, l.unitPrice, l.vatRate, l.vatCategory]);
  return hash(JSON.stringify([doc.kind, doc.number, doc.issueDate, doc.taxDate, doc.contactId || null, s.name, s.ico, s.dic,
    doc.totals && doc.totals.gross, doc.currency, lines, doc.category || null]));
}
