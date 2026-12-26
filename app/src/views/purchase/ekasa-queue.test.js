// Receipts read while eKasa could not answer are asked again later, and an
// answer completes the untouched draft. Invented receipts and companies only.
import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { createStore, memoryAdapter } from '../../store/index.js';
import { intakeFile } from './intake.js';
import { nextAttempt, lookupOnIntake } from './ekasa-lookup.js';
import { pendingLookups, retryLookups } from './ekasa-queue.js';

const dir = new URL('../../../../tests/fixtures/inbox/', import.meta.url);
const { company } = JSON.parse(readFileSync(new URL('cases.json', dir), 'utf8'));
const today = '2026-10-18';
const ID = 'O-0123456789ABCDEF0123456789ABCDEF';
const T0 = new Date('2026-10-18T10:00:00Z');
const later = (ms) => new Date(T0.getTime() + ms);
const fileOf = (name, text = 'x') => ({ name, type: 'image/jpeg', size: text.length, arrayBuffer: async () => new TextEncoder().encode(text).buffer });
const qrReader = () => async () => ({ kind: 'IMAGE', found: { xml: [], qr: [], text: '', ocrText: 'Pokladničný doklad' }, pages: [[]], canvases: [] });
const ANSWER = {
  receiptId: ID, okp: null, issuedAt: '2026-10-17T09:30:00Z', seller: { name: 'Obchod Skúška s.r.o.', ico: '35000001', address: 'Hlavná 1, Trnava' },
  items: [{ name: 'Papier', qty: '1', price: '3.60', vatRate: '23' }, { name: 'Pero', qty: '2', price: '1.20', vatRate: '23' }], totals: { total: '4.80' }
};

function transport(answers) {
  const calls = [];
  return {
    calls,
    gatewayUrl: (p) => p,
    async http({ body }) {
      calls.push(JSON.parse(body).receiptId);
      const next = answers.length > 1 ? answers.shift() : answers[0];
      if (next === 'offline') throw new Error('network down');
      if (next === 404) return { status: 404, ok: false, json: async () => ({ error: { code: 'EKASA_RECEIPT_NOT_FOUND' } }) };
      return { status: 200, ok: true, json: async () => next };
    }
  };
}

let store;
beforeEach(async () => {
  store = createStore({ adapter: memoryAdapter(), emitter: () => {} });
  await store.open();
  await store.createCompany({ ...company });
});

const scan = (deps = {}) => intakeFile(fileOf('blok-1.jpg'), { store, today, readFile: qrReader(), paper: async () => null, knownQr: ID, now: () => T0, ...deps });
const noWait = async () => {};

describe('backoff of a lookup', () => {
  it('waits 1, 5, 30 minutes, 2 and 6 hours, then a day', () => {
    const minutes = [1, 2, 3, 4, 5, 6, 9].map(n => (new Date(nextAttempt(n, 'OFFLINE', T0, T0.toISOString()).nextAt) - T0) / 60000);
    expect(minutes).toEqual([1, 5, 30, 120, 360, 1440, 1440]);
  });

  it('stops a receipt eKasa does not know after 7 days, a network failure after 30, and gives up on other errors', () => {
    const since = T0.toISOString();
    expect(nextAttempt(9, 'EKASA_RECEIPT_NOT_FOUND', later(7 * 86400000), since)).toEqual({ state: 'NOT_FOUND', nextAt: null });
    expect(nextAttempt(9, 'EKASA_RECEIPT_NOT_FOUND', later(6 * 86400000), since).state).toBe('PENDING');
    expect(nextAttempt(40, 'OFFLINE', later(30 * 86400000), since)).toEqual({ state: 'PENDING', nextAt: null, expired: true });
    expect(nextAttempt(1, 'VALIDATION_FAILED', T0, since).state).toBe('UNRESOLVABLE');
  });

  it('marks an offline receipt (OKP only) as unresolvable', () => {
    const okp = { kind: 'OFFLINE', receiptId: null, okp: '0A1B2C3D-4E5F6071-8293A4B5-C6D7E8F9-01234567', amount: '4.80' };
    expect(lookupOnIntake(okp, { asked: false, now: T0 })).toMatchObject({ state: 'UNRESOLVABLE', key: { okp: okp.okp, amount: '4.80' } });
  });
});

describe('intake of a scanned receipt', () => {
  it('stores the file hash and a done lookup', async () => {
    const out = await scan({ transport: transport([ANSWER]) });
    expect(out.doc.attachments[0].sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(out.doc.inbox.ekasaLookup).toMatchObject({ state: 'DONE', key: { receiptId: ID } });
    expect(out.doc.inbox.recognition).toMatchObject({ fields: { total: '4.8' }, lines: { count: 2, gross: '4.80' } });
  });

  it('does not store the same receipt twice', async () => {
    const first = await scan({ transport: transport([ANSWER]) });
    const again = await scan({ transport: transport([ANSWER]) });
    expect(again).toMatchObject({ doc: null, duplicateOf: first.doc.id });
    expect(store.list('documents')).toHaveLength(1);
  });
});

describe('the queue', () => {
  it('asks again once online, and completes the draft', async () => {
    const { doc } = await scan({ transport: transport(['offline']) });
    expect(doc.inbox.ekasaLookup).toMatchObject({ state: 'PENDING', attempts: 1, lastError: 'UPSTREAM_UNAVAILABLE' });
    expect(pendingLookups(store.list('documents'), T0)).toHaveLength(0);
    expect(pendingLookups(store.list('documents'), later(60000))).toHaveLength(1);
    const net = transport([ANSWER]);
    const result = await retryLookups({ store, paper: async () => null, transport: net, now: () => later(120000), wait: noWait });
    expect(result).toEqual([{ id: doc.id, state: 'DONE', applied: true, duplicateOf: null }]);
    const saved = store.get('documents', doc.id);
    expect(saved).toMatchObject({ number: ID, totals: { gross: '4.80' }, attachments: doc.attachments });
    expect(saved.lines).toHaveLength(2);
    expect(saved.inbox.warnings).not.toContain('UPSTREAM_UNAVAILABLE');
    expect(await retryLookups({ store, paper: async () => null, transport: net, now: () => later(600000), wait: noWait })).toEqual([]);
  });

  it('keeps the answer aside for a draft the user edited', async () => {
    const { doc } = await scan({ transport: transport(['offline']) });
    await store.update('documents', doc.id, { number: 'typed-by-hand' });
    await retryLookups({ store, paper: async () => null, transport: transport([ANSWER]), now: () => later(120000), wait: noWait });
    const saved = store.get('documents', doc.id);
    expect(saved.number).toBe('typed-by-hand');
    expect(saved.inbox.ekasaFound).toMatchObject({ receiptId: ID });
    expect(saved.inbox.ekasaLookup.state).toBe('DONE');
  });

  it('counts a not found answer and gives up after 7 days', async () => {
    const { doc } = await scan({ transport: transport([404]) });
    expect(doc.inbox.ekasaLookup).toMatchObject({ state: 'PENDING', lastError: 'EKASA_RECEIPT_NOT_FOUND' });
    await retryLookups({ store, paper: async () => null, transport: transport([404]), now: () => later(8 * 86400000), wait: noWait });
    expect(store.get('documents', doc.id).inbox.ekasaLookup).toMatchObject({ state: 'NOT_FOUND', attempts: 2 });
  });

  it('runs once when called twice at the same time and skips a draft confirmed meanwhile', async () => {
    const a = (await scan({ transport: transport(['offline']) })).doc;
    const net = transport([ANSWER]);
    const [one, two] = await Promise.all([
      retryLookups({ store, paper: async () => null, transport: net, now: () => later(120000), wait: noWait }),
      retryLookups({ store, paper: async () => null, transport: net, now: () => later(120000), wait: noWait })
    ]);
    expect(one).toBe(two);
    expect(net.calls).toEqual([ID]);
    expect(store.get('documents', a.id).inbox.ekasaLookup.state).toBe('DONE');

    const b = (await intakeFile(fileOf('blok-2.jpg'), { store, today, readFile: qrReader(), paper: async () => null, knownQr: 'O-FEDCBA9876543210FEDCBA9876543210', transport: transport(['offline']), now: () => T0 })).doc;
    await store.update('documents', b.id, { status: 'PROCESSED' });
    const quiet = transport([ANSWER]);
    expect(await retryLookups({ store, paper: async () => null, transport: quiet, now: () => later(120000), wait: noWait })).toEqual([]);
    expect(quiet.calls).toEqual([]);
  });
});

describe('applying an answer kept aside', () => {
  it('rebuilds the edited draft when the user asks', async () => {
    const { applyEkasaAnswer } = await import('./ekasa-queue.js');
    const { doc } = await scan({ transport: transport(['offline']) });
    await store.update('documents', doc.id, { number: 'typed-by-hand' });
    await retryLookups({ store, paper: async () => null, transport: transport([ANSWER]), now: () => later(120000), wait: noWait });
    const edited = store.get('documents', doc.id);
    await applyEkasaAnswer(store, edited, edited.inbox.ekasaFound, { force: true });
    const saved = store.get('documents', doc.id);
    expect(saved.number).toBe(ID);
    expect(saved.inbox.ekasaFound).toBeUndefined();
  });
});
