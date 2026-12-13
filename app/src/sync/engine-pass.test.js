// The listings of one sync pass (remote.js): a folder is listed once per
// pass, the listings a pass needs run side by side, a write drops the
// listing of its folder, and a write still asks Drive afresh, so a version
// another device wrote during the pass is merged, never overwritten.
import { describe, it, expect } from 'vitest';
import { mockDrive } from './drive-mock.js';
import { Remote, PATHS } from './remote.js';
import { Vault } from './vault.js';
import { unlock } from './account.js';
import { PASSWORD, opened, seeded } from './engine-fixtures.js';
import { attachmentsFolder } from './attachments/files.js';

const names = (m) => m.store.list('contacts').map(c => c.name).sort();

// The bridge of `drive` that counts listings per folder and the most
// listings in flight at once; `hold` keeps every listing waiting a tick.
function counting(drive, { onList = null } = {}) {
  const lists = [];
  let inFlight = 0;
  const bridge = {
    ...drive,
    lists,
    maxInFlight: 0,
    async list(folder) {
      lists.push(folder);
      inFlight += 1;
      bridge.maxInFlight = Math.max(bridge.maxInFlight, inFlight);
      try {
        await new Promise(resolve => setTimeout(resolve, 1));
        return onList ? await onList(folder) : await drive.list(folder);
      } finally {
        inFlight -= 1;
      }
    },
    get: (path) => drive.get(path),
    put: (path, data) => drive.put(path, data),
    delete: (path) => drive.delete(path)
  };
  return bridge;
}

describe('listings of one sync pass', () => {
  it('lists a folder once per pass and every time outside one', async () => {
    const drive = mockDrive();
    await drive.put(PATHS.readme, 'note');
    const bridge = counting(drive);
    const remote = new Remote({ drive: bridge, vault: new Vault() });
    await remote.stat(PATHS.readme);
    await remote.stat(PATHS.workspace);
    expect(bridge.lists).toEqual(['', '']);

    remote.beginPass();
    await remote.stat(PATHS.readme);
    await remote.stat(PATHS.workspace);
    await remote.list('');
    remote.endPass();
    expect(bridge.lists).toEqual(['', '', '']);
  });

  it('drops the listing of a folder written to and asks afresh when told', async () => {
    const drive = mockDrive();
    const bridge = counting(drive);
    const remote = new Remote({ drive: bridge, vault: new Vault() });
    remote.beginPass();
    expect((await remote.stat(PATHS.readme)).entry).toBeNull();
    await remote.put(PATHS.readme, 'note');
    expect((await remote.stat(PATHS.readme)).entry).toMatchObject({ version: '1' });
    // A write by someone else is seen only by a fresh look.
    await drive.put(PATHS.readme, 'other');
    expect((await remote.stat(PATHS.readme)).entry.version).toBe('1');
    expect((await remote.stat(PATHS.readme, { fresh: true })).entry.version).toBe('2');
    await remote.removeAt(PATHS.readme);
    expect((await remote.stat(PATHS.readme)).entry).toBeNull();
    remote.endPass();
  });

  it('does not keep a failed listing and leaves no unhandled rejection from a prefetch', async () => {
    const drive = mockDrive();
    await drive.put(PATHS.readme, 'note');
    const remote = new Remote({ drive, vault: new Vault() });
    remote.beginPass();
    drive.failNext = 'OFFLINE';
    remote.prefetch(['']);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect((await remote.stat(PATHS.readme)).entry).toMatchObject({ name: 'README.txt' });
    remote.endPass();
  });
});

describe('a sync pass over the listings', () => {
  it('lists the root, the company and its attachments once each, side by side, at a start with nothing new', async () => {
    const drive = mockDrive();
    const { a } = await seeded(drive);
    const companyId = a.store.activeCompanyId();
    const bridge = counting(drive);
    a.transport.drive = bridge;
    expect((await a.restart()).status).toBe('idle');
    expect([...bridge.lists].sort()).toEqual(['', attachmentsFolder(companyId), companyId].sort());
    expect(bridge.maxInFlight).toBeGreaterThanOrEqual(2);
  });

  it('merges a version another device wrote after the pass listed the folder instead of overwriting it', async () => {
    const drive = mockDrive();
    const { a } = await seeded(drive);
    const companyId = a.store.activeCompanyId();
    const b = await opened(drive);
    await b.engine.init({ auto: false });
    await unlock(b.engine, PASSWORD);

    // B uploads its contact right after A's pass has listed the company
    // folder, so the listing A holds names the version before B's.
    let raced = false;
    a.transport.drive = counting(drive, {
      onList: async (folder) => {
        const seen = await drive.list(folder);
        if (folder === companyId && raced === 'armed') {
          raced = true;
          await b.engine.flush();
        }
        return seen;
      }
    });
    await a.restart();
    await a.store.insert('contacts', { kind: 'PERSON', name: 'From A' });
    await b.store.insert('contacts', { kind: 'PERSON', name: 'From B' });
    raced = 'armed';
    const result = await a.engine.sync('manual');
    expect(raced).toBe(true);
    expect(result.ok).toBe(true);
    expect(names(a)).toEqual(['Beta', 'From A', 'From B']);
    await b.engine.sync('startup', { upload: false });
    expect(names(b)).toEqual(['Beta', 'From A', 'From B']);
  });
});
