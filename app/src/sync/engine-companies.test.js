// Data with many companies: an upload takes along the companies that are
// not open but hold work this device has not uploaded (companies.js).
import { describe, it, expect } from 'vitest';
import { setupEncryption, confirmSetup, unlock } from './account.js';
import { mockDrive } from './drive-mock.js';
import { PATHS } from './remote.js';
import { PASSWORD, FAST, opened, seeded } from './engine-fixtures.js';

describe('sync engine with many companies', () => {
  it('an upload takes along a company changed and left before its upload', async () => {
    const drive = mockDrive();
    const { a } = await seeded(drive);
    a.engine.startAuto();
    const first = a.store.activeCompanyId();
    const second = await a.store.createCompany({ name: 'Gama s. r. o.' });
    await a.store.insert('items', { name: 'Hour', price: '40.00' });
    // Back to the first company before any upload: the second is not open.
    await a.store.switchCompany(first);
    await a.store.insert('contacts', { kind: 'PERSON', name: 'Delta' });
    await a.engine.sync('manual');
    expect(drive.paths()).toContain(PATHS.company(second.id));
    const b = await opened(drive);
    await b.engine.init({ auto: false });
    await unlock(b.engine, PASSWORD);
    await b.store.switchCompany(second.id);
    await b.engine.sync('startup');
    expect(b.store.list('items').map(i => i.name)).toEqual(['Hour']);
    // Uploaded once, it is not written again while nothing changes.
    const writes = drive.writes;
    await a.engine.sync('manual');
    expect(drive.writes).toBe(writes);
  });

  it('uploads companies made before signing in with the first upload', async () => {
    const drive = mockDrive();
    const a = await opened(drive);
    const one = await a.store.createCompany({ name: 'Alfa s. r. o.' });
    const two = await a.store.createCompany({ name: 'Beta s. r. o.' });
    await a.store.switchCompany(one.id);
    await a.engine.init({ auto: false });
    await setupEncryption(a.engine, PASSWORD, FAST);
    expect((await confirmSetup(a.engine)).ok).toBe(true);
    expect(drive.paths()).toEqual(expect.arrayContaining([PATHS.company(one.id), PATHS.company(two.id)]));
  });
});
