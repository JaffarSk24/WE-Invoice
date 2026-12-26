// The guards of the eKasa queue: an answer never overwrites a draft that was
// confirmed or changed while eKasa was asked, the queue does not burn its
// backoff while the computer is offline, a lookup that failed for the network
// is asked as soon as the network is back, and the user can ask again by hand.
// Invented receipts and companies only.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { createStore, memoryAdapter } from '../../store/index.js';
import { intakeFile } from './intake.js';
import { pendingLookups, retryLookups, askEkasaAgain } from './ekasa-queue.js';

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
const offlineNet = { gatewayUrl: (p) => p, http: async () => { throw new Error('network down'); } };
const answering = (before = async () => {}) => ({ calls: 0, gatewayUrl: (p) => p, async http() { this.calls += 1; await before(); return { status: 200, ok: true, json: async () => ANSWER }; } });
const noWait = async () => {};

let store;
beforeEach(async () => {
  store = createStore({ adapter: memoryAdapter(), emitter: () => {} });
  await store.open();
  await store.createCompany({ ...company });
});
afterEach(() => { vi.unstubAllGlobals(); });

const scan = () => intakeFile(fileOf('blok-1.jpg'), { store, today, readFile: qrReader(), paper: async () => null, knownQr: ID, now: () => T0, transport: offlineNet });

describe('an answer that comes after the draft changed (data D5)', () => {
  it('is not written over a draft confirmed and paid while eKasa was asked', async () => {
    const { doc } = await scan();
    const net = answering(async () => {
      await store.update('documents', doc.id, { status: 'PAID', payments: [{ id: 'pay1', date: '2026-10-17', amount: '4.80', currency: 'EUR', method: 'CASH' }] });
    });
    const out = await retryLookups({ store, paper: async () => null, transport: net, now: () => later(120000), wait: noWait });
    expect(net.calls).toBe(1);
    expect(out).toEqual([]);
    const saved = store.get('documents', doc.id);
    expect(saved.status).toBe('PAID');
    expect(saved.payments).toHaveLength(1);
  });

  it('is not written over a draft edited while eKasa was asked', async () => {
    const { doc } = await scan();
    const net = answering(async () => { await store.update('documents', doc.id, { noteInternal: 'typed meanwhile' }); });
    await retryLookups({ store, paper: async () => null, transport: net, now: () => later(120000), wait: noWait });
    expect(store.get('documents', doc.id)).toMatchObject({ noteInternal: 'typed meanwhile', inbox: { ekasaLookup: { state: 'PENDING' } } });
  });
});

describe('the queue and the network (reading F5)', () => {
  it('asks nothing and counts no attempt while the computer is offline', async () => {
    const { doc } = await scan();
    vi.stubGlobal('navigator', { onLine: false });
    const net = answering();
    expect(await retryLookups({ store, paper: async () => null, transport: net, now: () => later(120000), wait: noWait })).toEqual([]);
    expect(net.calls).toBe(0);
    expect(store.get('documents', doc.id).inbox.ekasaLookup.attempts).toBe(1);
  });

  it('asks a lookup that failed for the network as soon as the network is back, whatever its backoff', async () => {
    const { doc } = await scan();
    await store.update('documents', doc.id, { inbox: { ...doc.inbox, ekasaLookup: { ...doc.inbox.ekasaLookup, nextAt: later(86400000).toISOString(), attempts: 6 } } });
    expect(pendingLookups(store.list('documents'), later(60000))).toHaveLength(0);
    expect(pendingLookups(store.list('documents'), later(60000), { online: true })).toHaveLength(1);
    const net = answering();
    const out = await retryLookups({ store, paper: async () => null, transport: net, now: () => later(60000), wait: noWait, online: true });
    expect(out).toMatchObject([{ id: doc.id, state: 'DONE', applied: true }]);
  });

  it('lets the user ask again a lookup whose month of asking is over', async () => {
    const { doc } = await scan();
    await store.update('documents', doc.id, { inbox: { ...doc.inbox, ekasaLookup: { ...doc.inbox.ekasaLookup, nextAt: null, expired: true } } });
    expect(pendingLookups(store.list('documents'), later(60000))).toHaveLength(0);
    expect(await askEkasaAgain(store, doc.id, { now: later(60000) })).toBe(true);
    expect(store.get('documents', doc.id).inbox.ekasaLookup.expired).toBeUndefined();
    expect(pendingLookups(store.list('documents'), later(60000))).toHaveLength(1);
    await store.update('documents', doc.id, { status: 'PROCESSED' });
    expect(await askEkasaAgain(store, doc.id)).toBe(false);
  });
});

// A transport that runs `meanwhile` (another write, here or synced from another Mac) and then fails for the network.
const failingAfter = (meanwhile) => ({ calls: 0, gatewayUrl: (p) => p, async http() { this.calls += 1; await meanwhile(); throw new Error('network down'); } });

describe('a lookup that fails after the draft changed (data D5)', () => {
  it('leaves a draft confirmed while eKasa was asked as it is', async () => {
    const { doc } = await scan();
    let confirmed;
    const net = failingAfter(async () => {
      confirmed = await store.update('documents', doc.id, { status: 'PROCESSED', payments: [{ id: 'pay1', date: '2026-10-17', amount: '4.80', currency: 'EUR', method: 'CASH' }] });
    });
    const out = await retryLookups({ store, paper: async () => null, transport: net, now: () => later(120000), wait: noWait });
    expect(net.calls).toBe(1);
    expect(out).toEqual([]);
    expect(store.get('documents', doc.id)).toEqual(confirmed);
  });

  it('keeps a confirmation made while eKasa was asked and changes only the lookup', async () => {
    const { doc } = await scan();
    const net = failingAfter(async () => {
      const now = store.get('documents', doc.id);
      await store.update('documents', doc.id, { noteInternal: 'typed meanwhile', inbox: { ...now.inbox, needsConfirmation: false, confirmedAt: '2026-10-18T10:01:00.000Z' } });
    });
    const out = await retryLookups({ store, paper: async () => null, transport: net, now: () => later(120000), wait: noWait });
    expect(out).toMatchObject([{ id: doc.id, state: 'PENDING', error: 'UPSTREAM_UNAVAILABLE' }]);
    expect(store.get('documents', doc.id)).toMatchObject({
      noteInternal: 'typed meanwhile', inbox: { needsConfirmation: false, confirmedAt: '2026-10-18T10:01:00.000Z', ekasaLookup: { state: 'PENDING', attempts: 2, lastError: 'UPSTREAM_UNAVAILABLE' } }
    });
  });
});

describe('the network coming back during a run (reading F5)', () => {
  it('queues one more pass that asks the lookup the run just failed for the network', async () => {
    const { doc } = await scan();
    let release;
    const gate = new Promise((r) => { release = r; });
    const net = { calls: 0, gatewayUrl: (p) => p, async http() { this.calls += 1; if (this.calls === 1) { await gate; throw new Error('network down'); } return { status: 200, ok: true, json: async () => ANSWER }; } };
    const deps = { store, transport: net, now: () => later(120000), wait: noWait };
    const first = retryLookups(deps);
    const second = retryLookups({ ...deps, online: true });
    expect(second).not.toBe(first);
    release();
    await first;
    expect(await second).toMatchObject([{ id: doc.id, state: 'DONE', applied: true }]);
    expect(net.calls).toBe(2);
    expect(store.get('documents', doc.id).inbox.ekasaLookup.state).toBe('DONE');
  });
});
