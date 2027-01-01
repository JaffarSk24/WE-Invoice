// The offline queue of eKasa lookups: Inbox drafts whose receipt could not
// be asked of eKasa (no network, eKasa down, the receipt not uploaded yet)
// are asked again with a backoff. An answer completes the draft when the
// user has not touched it; an edited draft only keeps the answer
// (inbox.ekasaFound) for the review to offer. A lookup only adds: it never
// changes a confirmed document.
import { recognizeEkasaReceipt, mergeRecognitions, draftFromRecognition, findSupplierContact, findReceiptDuplicate, isOwnReceipt } from '@we-invoice/core';
import { fetchEkasaReceipt } from './ekasa.js';
import { nextAttempt, compactRecognition, storedRecognition, draftFingerprint } from './ekasa-lookup.js';
import { ownReceiptAnswer, markOwnAnswersKeptAside } from './own-receipt-draft.js';
import { readyItems } from './receipt-items.js';
import { paperForFrame, dropFile } from './receipt-paper.js';
import { todayLocal } from '../../components/dates.js';

// The gateway allows 20 lookups a minute per client.
export const SPACING_MS = 3500;
const EVERY_MS = 10 * 60 * 1000;
// Warnings the failed lookup left on the draft; an answer clears them.
const LOOKUP_WARNINGS = new Set(['OFFLINE', 'UPSTREAM_UNAVAILABLE', 'EKASA_RECEIPT_NOT_FOUND', 'RATE_LIMITED', 'TOO_MANY_REQUESTS']);

const lookupOf = (doc) => (doc && doc.inbox && doc.inbox.ekasaLookup) || null;

// Failures that only the network caused: asked again as soon as the network is back, whatever the backoff.
const NETWORK = new Set(['OFFLINE', 'UPSTREAM_UNAVAILABLE']);

/**
 * Drafts whose lookup is due: waiting in the Inbox, PENDING, next attempt not in the future.
 * online: the network just came back, so a lookup that failed for the network is due now (one past its month too).
 */
export function pendingLookups(documents, now, { online = false } = {}) {
  return (documents || []).filter((d) => {
    const l = lookupOf(d);
    if (!(d.status === 'TO_PROCESS' && !d.deleted && l && l.state === 'PENDING' && l.key && l.key.receiptId)) return false;
    if (online && NETWORK.has(l.lastError)) return true;
    return l.nextAt && new Date(l.nextAt).getTime() <= now.getTime();
  });
}

// A draft written since it was read (a time of the same millisecond still differs in content).
const changedSince = (before, after) => after.updatedAt !== before.updatedAt || JSON.stringify(after) !== JSON.stringify(before);

// The browser says it has no network: asking would only use up a step of the backoff.
const offline = () => typeof navigator !== 'undefined' && navigator && navigator.onLine === false;

/**
 * Puts an eKasa answer on a waiting draft. The inbox part is rebuilt, so an answer kept aside (ekasaFound) goes with it.
 * force: the user asked to apply it to a draft they changed. attachment: the PDF of the answer, stored, that takes the place of the
 * camera frame; it does so on an edited draft too, for the file is no field the user typed.
 * @returns {Promise<{doc: object, applied: boolean, recognition: object|null}>} applied: the draft was rebuilt from the answer
 */
export async function applyEkasaAnswer(store, doc, data, { now = new Date(), today = todayLocal(), lineName = '', force = false, attachment = null } = {}) {
  if (isOwnReceipt(data, store.company())) {
    // Income: marked as the company's own receipt, never rebuilt into an expense.
    await ownReceiptAnswer(store, doc, data, { now, attachment, keep: true });
    return { doc: store.get('documents', doc.id), applied: false, recognition: null };
  }
  const lookup = { ...lookupOf(doc), state: 'DONE', nextAt: null, lastError: null, readAt: now.toISOString() };
  const { cameraFrame, ...inbox } = doc.inbox || {};
  const attachments = (doc.attachments || []).map(a => (attachment && a.id === cameraFrame ? attachment : a));
  if (!force && draftFingerprint(doc) !== lookup.fingerprint) {
    // The user changed the draft: the answer waits for the review to apply it, never over typed values.
    const updated = await store.update('documents', doc.id, { attachments, inbox: { ...inbox, ekasaFound: data, ekasaLookup: lookup } });
    if (attachment) await dropFile(cameraFrame);
    return { doc: updated, applied: false, recognition: null };
  }
  const recognition = mergeRecognitions(recognizeEkasaReceipt(data), storedRecognition(inbox.recognition));
  const company = store.company();
  const contact = findSupplierContact(store.list('contacts'), recognition.fields);
  const template = contact ? contact.purchaseTemplate || null : null;
  const draft = readyItems(store, draftFromRecognition(recognition, { company, today: doc.receivedDate || today, contact, template, lineName }));
  const warnings = (inbox.warnings || []).filter(w => !LOOKUP_WARNINGS.has(w));
  const patch = {
    ...draft,
    attachments,
    inbox: { ...draft.inbox, ...(inbox.invoiceNumber ? { invoiceNumber: inbox.invoiceNumber } : {}), warnings, recognition: compactRecognition(recognition), ekasaLookup: { ...lookup, fingerprint: draftFingerprint(draft) } }
  };
  const updated = await store.update('documents', doc.id, patch);
  if (attachment) await dropFile(cameraFrame);
  return { doc: updated, applied: true, recognition };
}

// A draft still waiting for this lookup, read now: null once it was confirmed, deleted or answered meanwhile.
function stillWaiting(store, id) {
  const doc = store.get('documents', id);
  const lookup = lookupOf(doc);
  return doc && !doc.deleted && doc.status === 'TO_PROCESS' && lookup && lookup.state === 'PENDING' ? doc : null;
}

/**
 * Records a failed lookup on the draft as it is now (re-read after the
 * request): only inbox.ekasaLookup changes, so a confirmation, a payment or
 * an edit made while eKasa was asked is never written over with the copy
 * read before. A draft no longer waiting is left alone.
 * @returns {Promise<{state: string}|null>} null when nothing was written
 */
async function recordFailure(store, id, code, at) {
  const fresh = stillWaiting(store, id);
  if (!fresh) return null;
  const lookup = lookupOf(fresh);
  const attempts = (lookup.attempts || 0) + 1;
  const next = nextAttempt(attempts, code, at, lookup.since);
  await store.update('documents', fresh.id, { inbox: { ...fresh.inbox, ekasaLookup: { ...lookup, ...next, attempts, lastError: code } } });
  return { state: next.state };
}

let running = null;
let queued = null;

async function runQueue({ store, transport, now, wait, lineName, online, paper }) {
  await markOwnAnswersKeptAside(store, now());
  if (offline()) return [];
  const due = pendingLookups(store.list('documents'), now(), { online });
  const results = [];
  for (let i = 0; i < due.length; i += 1) {
    if (i > 0) await wait(SPACING_MS);
    // The draft may have been confirmed, edited or deleted while the queue waited.
    const doc = stillWaiting(store, due[i].id);
    if (!doc) continue;
    const lookup = lookupOf(doc);
    const at = now();
    let data;
    try {
      data = await fetchEkasaReceipt(transport, lookup.key.receiptId);
    } catch (e) {
      const code = (e && e.code) || 'UPSTREAM_UNAVAILABLE';
      const written = await recordFailure(store, doc.id, code, at);
      if (written) results.push({ id: doc.id, state: written.state, error: code });
      continue;
    }
    const attachment = await paperForFrame(doc, data, { now: at, ...(paper ? { paper } : {}) });
    // The draft may have been confirmed, paid or edited (here or on another Mac) while eKasa was asked: the answer then goes nowhere.
    const fresh = stillWaiting(store, doc.id);
    if (!fresh || changedSince(doc, fresh)) {
      if (attachment) await dropFile(attachment.id);
      continue;
    }
    // Another draft or payment may hold the receipt by now: this one stays for the user to delete.
    const other = findReceiptDuplicate(store.list('documents').filter(d => d.id !== fresh.id), { receiptId: data.receiptId, okp: data.okp || null });
    if (isOwnReceipt(data, store.company())) {
      // The company's own receipt is income: onto its payment, never an expense.
      const paid = await ownReceiptAnswer(store, fresh, data, { now: at, attachment, keep: Boolean(other) });
      results.push({ id: doc.id, state: 'DONE', applied: false, own: true, paid, duplicateOf: other ? other.documentId : null });
      continue;
    }
    const applied = await applyEkasaAnswer(store, fresh, data, { now: at, today: todayLocal(), lineName, attachment });
    results.push({ id: doc.id, state: 'DONE', applied: applied.applied, duplicateOf: other ? other.documentId : null });
  }
  return results;
}

/**
 * Asks eKasa again for every due lookup, one after another. Only one run at
 * a time: a second call while one runs gets the same result, except that
 * the network coming back during a run queues one more pass that asks the
 * lookups failed for the network (the run going on may have chosen its
 * drafts before).
 * @param {{store: object, transport: object, now?: () => Date, wait?: (ms: number) => Promise<void>,
 *   lineName?: string, online?: boolean, paper?: Function}} deps  paper: makes the PDF of an answer (receiptPaper)
 */
export function retryLookups({ store, transport, now = () => new Date(), wait = ms => new Promise(r => setTimeout(r, ms)), lineName = '', online = false, paper = null }) {
  if (!store || !transport) return Promise.resolve([]);
  const deps = { store, transport, now, wait, lineName, online, paper };
  if (running) {
    if (!online) return running;
    if (!queued) queued = running.catch(() => []).then(() => { queued = null; return retryLookups(deps); });
    return queued;
  }
  running = runQueue(deps).finally(() => { running = null; });
  return running;
}

let started = false;
let runNow = null;

/**
 * The user asks eKasa again for one waiting receipt (also one whose month of
 * asking is over): it is due now, and the queue runs when it is started.
 * @returns {Promise<boolean>} false when the draft no longer waits for eKasa
 */
export async function askEkasaAgain(store, docId, { now = new Date() } = {}) {
  const doc = store.get('documents', docId);
  const lookup = lookupOf(doc);
  if (!doc || doc.status !== 'TO_PROCESS' || !lookup || lookup.state !== 'PENDING') return false;
  const { expired, ...rest } = lookup;
  void expired;
  await store.update('documents', doc.id, { inbox: { ...doc.inbox, ekasaLookup: { ...rest, nextAt: now.toISOString() } } });
  if (runNow) await runNow();
  return true;
}

/**
 * Runs the queue now, when the network comes back and every ten minutes.
 * @param {{getStore: () => object|null, transport: object, lineName?: () => string}} deps
 * @returns {{run: () => Promise<object[]>}}
 */
export function startEkasaQueue({ getStore, transport, lineName = () => '' }) {
  const run = (options = {}) => {
    const store = getStore();
    if (!store || !store.company()) return Promise.resolve([]);
    return retryLookups({ store, transport, lineName: lineName(), online: Boolean(options.online) }).catch((e) => { console.warn('eKasa queue failed', e); return []; });
  };
  runNow = () => run();
  if (!started && typeof window !== 'undefined' && window.addEventListener) {
    started = true;
    window.addEventListener('online', () => run({ online: true }));
    setInterval(() => run(), EVERY_MS);
  }
  run();
  return { run };
}
