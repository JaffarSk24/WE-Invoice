// Shared by the sync engine tests: machines with their own store, keyring
// and sync state over one mocked Drive, and a first machine seeded with a
// company, encryption on and everything uploaded.
import { expect } from 'vitest';
import { Store } from '../store/store.js';
import { memoryAdapter } from '../store/local.js';
import { SyncEngine } from './engine.js';
import { setupEncryption, confirmSetup } from './account.js';
import { memoryKeyring } from './keyring.js';
import { Vault } from './vault.js';

export const PASSWORD = 'correct horse battery';
export const FAST = { iterations: 2000 };

// One clock for every machine, so the order of operations in a test is the
// order of their timestamps.
let tick = 0;
export const now = () => new Date(Date.UTC(2026, 9, 18, 9, 0, 0, tick++)).toISOString();

// A machine: its own store, keyring and sync state over the shared Drive.
export function machine(drive, { signedIn = true } = {}) {
  const events = [];
  const adapter = memoryAdapter();
  const emit = (name, payload) => events.push({ name, payload });
  const store = new Store({ adapter, emit, now });
  const auth = { signedIn, email: 'owner@example.com' };
  const transport = {
    platform: 'web', drive,
    auth: { status: async () => ({ signedIn: auth.signedIn, email: auth.email }), signIn: async () => { auth.signedIn = true; return { email: auth.email }; }, signOut: async () => { auth.signedIn = false; } }
  };
  const keyring = memoryKeyring();
  const make = (options = {}) => new SyncEngine({ store, transport, vault: new Vault(keyring), emit, now, idleMs: null, intervalMs: 0, readme: 'WE Invoice folder', ...options });
  const m = { store, adapter, events, transport, keyring, auth, engine: make(), make, now };
  m.restart = async (options) => { m.engine = make(options); await m.engine.init({ auto: false }); return m.engine.state; };
  m.statuses = () => events.filter(e => e.name === 'sync:status').map(e => e.payload.status);
  return m;
}

export async function opened(drive, options) {
  const m = machine(drive, options);
  await m.store.open();
  return m;
}

// A first machine with a company, encryption on and everything uploaded.
export async function seeded(drive) {
  const a = await opened(drive);
  await a.store.createCompany({ name: 'Alfa s. r. o.', legalForm: 'SRO', series: [{ id: 's1', kind: 'INVOICE', mask: 'FA{YYYY}{N:4}', reset: 'YEARLY' }] });
  await a.store.insert('contacts', { kind: 'COMPANY', name: 'Beta' });
  await a.engine.init({ auto: false });
  expect(a.engine.state.status).toBe('setup');
  const { words } = await setupEncryption(a.engine, PASSWORD, FAST);
  const result = await confirmSetup(a.engine);
  expect(result.ok).toBe(true);
  return { a, words };
}
