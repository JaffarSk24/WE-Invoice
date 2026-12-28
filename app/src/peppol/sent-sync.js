// What the provider knows about documents this company sent (GET
// document/sent, a Verteco extension of SAPI-SK). An invoice sent outside
// this app, from the provider's portal or from another program, takes the delivery state of its record, so it no longer
// waits to be sent (and is never sent a second time); an invoice accepted
// from here learns that it was delivered.
//
// Nothing is ever created from the provider's list: a record only annotates
// the one document that carries its number. One record belongs to one
// document at most, and a number that two documents carry, or whose
// receiver is not the document's buyer, is left alone and reported.
import { askNumbers, refusedForGood } from './sent-numbers.js';

const OUT_KINDS = new Set(['INVOICE', 'CREDIT_NOTE', 'DEBIT_NOTE', 'ADVANCE_TAX_DOC', 'SELF_BILLING']);
const SKIP_STATUSES = new Set(['DRAFT', 'CANCELLED']);
const BUSY = new Set(['VALIDATING', 'READY', 'SENDING']);
const OWN_SENT = new Set(['ACCEPTED', 'DELIVERED', 'FAILED', 'REJECTED']);
const MAX_PAGES = 50;
// Documents older than this are not looked for (Peppol in Slovakia is young; the list stays short).
const WINDOW_DAYS = 400;
const SETTLED_DAYS = 30;
const DAY_MS = 86400000;

// The provider's words for the state of a sent document, as the app's states.
const STATES = {
  delivered: 'DELIVERED',
  pending: 'ACCEPTED', submitted: 'ACCEPTED', sent: 'ACCEPTED', accepted: 'ACCEPTED',
  // Taken over and reported to the tax office, but the receiver is not in the network (yet).
  undeliverable: 'ACCEPTED',
  rejected: 'REJECTED', failed: 'FAILED'
};
const RANK = { DELIVERED: 3, ACCEPTED: 2, REJECTED: 1, FAILED: 1 };

// Digits of a tax id or a participant id: "0245:2120000001", "iso6523-actorid-upis::0245:2120000001",
// "9950:SK2120000001", "SK2120000001", "2120000001".
const idDigits = (value) => String(value || '').split(':').pop().replace(/^[A-Z]{2}/i, '').replace(/\D/g, '');

function buyerIds(document, contacts) {
  const contact = document.contactId ? contacts.get(document.contactId) : null;
  return [document.buyer?.peppolId, document.buyer?.dic, document.buyer?.icDph, contact?.peppolId, contact?.dic, contact?.icDph]
    .map(idDigits).filter(Boolean);
}

/** Does the record go to this document's buyer? Unknown on either side counts as yes. */
export function sentToBuyer(document, record, contacts = new Map()) {
  if (!record.receiverId) return true;
  const ids = buyerIds(document, contacts);
  return !ids.length || ids.includes(idDigits(record.receiverId));
}

/**
 * The record to follow among several for one number: the furthest state,
 * then the record the document already points at, then the latest. A later
 * delivered attempt always wins over a refused one the document knows.
 */
export function bestRecord(records, current = null) {
  return records
    .filter(r => STATES[r.status])
    .sort((a, b) => (RANK[STATES[b.status]] - RANK[STATES[a.status]]) || ((b.id === current) - (a.id === current)) || String(b.at || '').localeCompare(String(a.at || '')))[0] || null;
}

// Another program retries a failed transfer itself for about a day; after that it has given up and the app may send.
const GIVE_UP_MS = 2 * DAY_MS;

/** Is a transfer that failed outside the app still somebody else's to retry? */
export function failedElsewhereRecently(peppol, at) {
  if (!peppol || peppol.direction !== 'OUT' || !peppol.external || peppol.status !== 'FAILED') return false;
  const since = Date.parse(peppol.sentAt || '');
  return !Number.isFinite(since) || Date.parse(at) - since < GIVE_UP_MS;
}

/**
 * The Peppol state a document gets from a provider record, or null when
 * nothing would change.
 * @param {object} document
 * @param {object} record  a row of adapter.sent()
 * @param {string} providerId
 */
export function stateFromRecord(document, record, providerId) {
  const status = STATES[record.status];
  if (!status) return null;
  const old = document.peppol?.direction === 'OUT' ? document.peppol : null;
  // Handed to the provider by this app (accepted, or a send whose answer was lost or refused): the
  // app's own e-invoice, whose record only brings news. One that never left (INVALID) is not.
  const mine = Boolean(old && (old.revision || 0) > 0 && !old.external);
  // The provider's id of the app's own send (older versions stored the document's own id there instead).
  const knownId = mine && old.providerMessageId && old.providerMessageId !== document.id ? old.providerMessageId : null;
  // The app's own send follows only its own record, never another one under the same number.
  if (knownId && knownId !== record.id) return null;
  const own = mine && (OWN_SENT.has(old.status) || knownId === record.id);
  // Never step back to another record: an older refused attempt does not undo a later accepted one.
  if (old?.status && RANK[old.status] && old.providerMessageId && old.providerMessageId !== record.id && RANK[status] < RANK[old.status]) return null;
  const problem = status === 'REJECTED' || status === 'FAILED';
  const next = {
    ...(old || {}),
    direction: 'OUT',
    status,
    providerId: old?.providerId || providerId,
    providerMessageId: record.id,
    sentAt: (own && old.sentAt) || record.sentAt || record.at || null,
    deliveredAt: status === 'DELIVERED' ? (record.deliveredAt || record.at || null) : null,
    errors: problem ? [{ code: status === 'REJECTED' ? 'PEPPOL_REJECTED' : 'PEPPOL_SERVER', message: String(record.reason || '').slice(0, 500), field: null }] : [],
    revision: old?.revision || 0,
    nextAttemptAt: null,
    nextCheckAt: null,
    external: !own
  };
  const same = old && ['status', 'providerMessageId', 'deliveredAt', 'external'].every(k => (old[k] ?? null) === (next[k] ?? null))
    && JSON.stringify(old.errors || []) === JSON.stringify(next.errors);
  return same ? null : next;
}

/**
 * @param {{store: object, connect: () => Promise<object>, emit?: Function, now?: () => string,
 *   asked?: Map<string, Map<string, number>>, numbers?: Map<string, string|null>, isSending?: (id: string) => boolean, maxQueries?: number, askAgainMs?: number}} deps
 *   asked: when each number may be asked for by itself again, per record (kept by the caller between runs);
 *   numbers: the number of each record read from its XML, null when the provider keeps none (kept by the caller);
 *   isSending: a document being sent right now is left to the send;
 *   maxReads: records whose XML is read in one run; maxQueries: numbers asked for by themselves in one run
 */
export function createSentSync({ store, connect, emit = () => {}, now = () => new Date().toISOString(), asked = new Map(), numbers = new Map(), isSending = () => false, maxReads = 100, maxQueries = 40, askAgainMs = 6 * 3600000 }) {
  /**
   * @returns {Promise<{supported: boolean, linked: number, updated: number, conflicts: string[], missing: string[], deferred: number}>}
   *   linked: documents sent elsewhere that now show their state; updated: documents sent from here whose state moved;
   *   conflicts: numbers left alone (two documents, another receiver, a record that belongs to another document);
   *   missing: numbers the provider sent that no document of the company carries
   */
  async function run() {
    const result = { supported: true, linked: 0, updated: 0, conflicts: [], missing: [], deferred: 0 };
    const company = store.company();
    if (!company || store.readOnly) return result;
    const documents = store.list('documents');
    const contacts = new Map(store.list('contacts').map(c => [c.id, c]));
    const live = documents.filter(d => OUT_KINDS.has(d.kind) && !SKIP_STATUSES.has(d.status) && d.number);
    // Waiting for a state: never sent, a problem, or accepted and not yet known as delivered. B2C documents never go through Peppol.
    const open = (d) => !(d.peppol?.direction === 'OUT' && (d.peppol.status === 'DELIVERED' || BUSY.has(d.peppol.status))) && buyerIds(d, contacts).length > 0;
    const from = new Date(Date.parse(now()) - WINDOW_DAYS * DAY_MS).toISOString().slice(0, 10);
    // One taken over long ago and never confirmed (a foreign access point may never confirm) is not asked about for ever.
    const settled = new Date(Date.parse(now()) - SETTLED_DAYS * DAY_MS).toISOString();
    const stale = (d) => d.peppol?.direction === 'OUT' && d.peppol.status === 'ACCEPTED' && d.peppol.sentAt && d.peppol.sentAt < settled;
    const wanted = live.filter(d => open(d) && !stale(d) && (!d.issueDate || d.issueDate >= from));
    if (!wanted.length) return result;

    const connection = await connect();
    const adapter = connection.adapter;
    if (typeof adapter.sent !== 'function') return { ...result, supported: false };

    const at = now();
    const earliest = wanted.reduce((min, d) => (d.issueDate && (!min || d.issueDate < min) ? d.issueDate : min), null) || at.slice(0, 10);
    const since = `${new Date(Date.parse(`${earliest}T00:00:00Z`) - DAY_MS).toISOString().slice(0, 10)}T00:00:00Z`;
    const listed = [];
    let cursor = null;
    let pages = 0;
    do {
      const page = await adapter.sent({ since, cursor });
      if (!page) return { ...result, supported: false };
      listed.push(...page.items);
      cursor = page.next;
    } while (cursor && ++pages < MAX_PAGES);

    const owner = new Map(documents.filter(d => d.peppol?.direction === 'OUT' && d.peppol.providerMessageId).map(d => [d.peppol.providerMessageId, d.id]));
    // The provider's list carries no numbers (Verteco): each record learns its number from the
    // document that already follows it, else from its own XML, those of a waiting buyer and the newest first; read once per run of the app.
    let reads = 0;
    // Records whose XML has its turn in the next run.
    const later = new Set();
    const buyers = new Set(wanted.flatMap(d => buyerIds(d, contacts)));
    const awaited = (r) => (!r.receiverId || buyers.has(idDigits(r.receiverId)) ? 1 : 0);
    let readable = typeof adapter.sentNumber === 'function';
    for (const r of [...listed].sort((a, b) => (awaited(b) - awaited(a)) || String(b.at || '').localeCompare(String(a.at || '')))) {
      if (r.invoiceNumber) continue;
      const holder = owner.has(r.id) ? documents.find(d => d.id === owner.get(r.id)) : null;
      if (holder?.number) { r.invoiceNumber = holder.number; continue; }
      const key = `${company.id}|${r.id}`;
      if (numbers.has(key)) { r.invoiceNumber = numbers.get(key); continue; }
      if (!readable) continue;
      if (reads >= maxReads) { later.add(r.id); continue; }
      reads++;
      try {
        r.invoiceNumber = await adapter.sentNumber(r.id);
        numbers.set(key, r.invoiceNumber);
      } catch (error) {
        console.warn('peppol: the number of a sent document not read', error.code || error.name);
        // This one document refused (not sign-in, limits or the network): it has no number to give, the others are read on.
        if (refusedForGood(error)) numbers.set(key, null);
        // Anything else is not an answer: no more XML this time, the numbers left are asked one by one.
        else readable = false;
      }
    }
    // A whole list that names its numbers (or is empty) is the whole answer; one that does not is asked number by number.
    const named = !cursor && listed.every(r => r.invoiceNumber);
    const byNumber = new Map();
    for (const r of listed) if (r.invoiceNumber) byNumber.set(r.invoiceNumber, [...(byNumber.get(r.invoiceNumber) || []), r]);
    const byDocNumber = new Map();
    for (const d of live) byDocNumber.set(d.number, [...(byDocNumber.get(d.number) || []), d]);

    // The newest first: the invoices of these days are the ones most likely sent, and are not left behind the cap.
    const newest = [...wanted].sort((a, b) => String(b.issueDate || '').localeCompare(String(a.issueDate || '')));
    const waiting = [...new Set(newest.map(d => d.number))];
    if (!named) {
      const unnamed = new Map(listed.filter(r => !r.invoiceNumber && !later.has(r.id) && STATES[r.status]).map(r => [r.id, r]));
      const numberOf = new Map(listed.filter(r => r.invoiceNumber).map(r => [r.id, r.invoiceNumber]));
      const { found, deferred } = await askNumbers({
        adapter, companyId: company.id, at, unnamed, carriers: byDocNumber, numbers: waiting,
        buyerIds: (d) => buyerIds(d, contacts), digits: idDigits, cut: Boolean(cursor), listedCount: listed.length,
        asked, numberOf, known: numbers, maxQueries, askAgainMs
      });
      for (const [number, rows] of found) {
        const own = byNumber.get(number) || [];
        byNumber.set(number, [...own, ...rows.filter(r => !own.some(x => x.id === r.id))]);
      }
      result.deferred = deferred.filter(number => !byNumber.has(number)).length + later.size;
    }
    for (const number of waiting) {
      const records = byNumber.get(number);
      if (!records?.length) continue;
      // Which documents of the company carry this number and go to the record's receiver.
      const carriers = (byDocNumber.get(number) || []).filter(d => records.some(r => sentToBuyer(d, r, contacts)));
      if (carriers.length !== 1) {
        result.conflicts.push(number);
        continue;
      }
      // The document as it is now: a send or an import may have changed it while the provider answered.
      const document = store.get('documents', carriers[0].id);
      if (!document || !open(document) || isSending(document.id)) continue;
      const record = bestRecord(records.filter(r => sentToBuyer(document, r, contacts)), document.peppol?.providerMessageId || null);
      if (!record) continue;
      const holder = owner.get(record.id);
      if (holder && holder !== document.id) {
        result.conflicts.push(number);
        continue;
      }
      const next = stateFromRecord(document, record, connection.provider.id);
      if (!next) continue;
      await store.update('documents', document.id, { peppol: next });
      owner.set(record.id, document.id);
      emit('peppol:status', { documentId: document.id, status: next.status });
      if (next.external) result.linked++;
      else result.updated++;
    }

    if (named) {
      const known = new Set(documents.filter(d => OUT_KINDS.has(d.kind) && d.number).map(d => d.number));
      result.missing = [...new Set(listed.filter(r => !known.has(r.invoiceNumber) && !owner.has(r.id)).map(r => r.invoiceNumber))].sort();
    }
    result.conflicts = [...new Set(result.conflicts)].sort();
    return result;
  }

  return { run };
}

/**
 * Was this document already sent, from anywhere? Asked right before the app
 * sends it, so that an invoice sent elsewhere moments ago is not sent twice.
 * Returns the provider's record to follow, or null when the document may be
 * sent: no record, only refused ones, or a failed transfer of the app's own
 * (sent again under the same key). Throws when the provider cannot answer.
 * @param {object} adapter
 * @param {object} document  as it was before this send started
 * @param {object|null} contact
 * @param {string} [at]  now
 */
export async function sentBefore(adapter, document, contact = null, at = new Date().toISOString()) {
  if (typeof adapter.sent !== 'function' || !document.number) return null;
  let page;
  try {
    page = await adapter.sent({ invoiceNumber: document.number });
  } catch (error) {
    // A question the provider refuses (a 4xx other than sign-in and limits) must not stop every send; the provider still refuses a second document under one number.
    const status = Number(error.status || 0);
    if (status >= 400 && status < 500 && ![401, 403, 408, 429].includes(status)) {
      console.warn('peppol: the list of sent documents did not answer', status);
      return null;
    }
    throw error;
  }
  if (!page) return null;
  const contacts = new Map(contact ? [[contact.id, contact]] : []);
  const records = page.items.filter(r => (!r.invoiceNumber || r.invoiceNumber === document.number) && sentToBuyer(document, r, contacts));
  const record = bestRecord(records, document.peppol?.providerMessageId || null);
  if (!record || STATES[record.status] === 'REJECTED') return null;
  if (STATES[record.status] === 'FAILED') {
    const own = document.peppol && !document.peppol.external && (document.peppol.revision || 0) > 0;
    // The app's own failed transfer is sent again under the same key; another program's, once it has given up.
    if (own && (!document.peppol.providerMessageId || document.peppol.providerMessageId === record.id)) return null;
    if (!failedElsewhereRecently({ direction: 'OUT', external: true, status: 'FAILED', sentAt: record.sentAt || record.at }, at)) return null;
  }
  return record;
}
