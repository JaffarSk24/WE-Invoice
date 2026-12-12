// The move archive: built and read back unchanged, without the companies'
// secrets, the sync keys or deleted companies; refused when a byte
// changed, an entry was added or removed, the format or the schema is
// newer than the reader, or the data root is not whole.
import { describe, it, expect } from 'vitest';
import { buildMoveArchive, stripSecrets, sha256Hex, MOVE_FORMAT, MOVE_EXCLUDED } from './move.js';
import { buildZip } from './zip.js';
import { readZip } from '../imports/zip.js';
import { readMoveArchive, isSealedMove } from '../imports/move.js';

const A = '01a26bc6-5ff4-74b0-b3b1-861221d4f35b';
const B = '01a26bc6-5ff4-74b0-b3b1-861221d4f35c';
const bytes = (text) => new TextEncoder().encode(text);
const ctx = { now: '2026-12-20T18:04:11+01:00', app: { name: 'WE Invoice', version: '0.1.16' }, time: '2026-12-20T18:04:11' };
const read = (zip, extra = {}) => readMoveArchive(zip, { schemaVersion: 1, ...extra });

function root(companyId, name, ico) {
  return {
    schemaVersion: 1, companyId, updatedAt: '2026-12-01T10:00:00Z',
    company: { id: companyId, name, ico, dic: '2020123402', secrets: { smtpPassword: 'hunter22', peppolKey: 'pk_live_1' } },
    contacts: [{ id: 'k1', name: 'Odberateľ' }, { id: 'k2', name: 'Zmazaný', deleted: true }],
    documents: [{ id: 'd1', number: 'FA2026001', attachments: [{ id: 'f1', name: 'scan.pdf' }], peppol: { xmlFileId: '2026/d1', pdfFileId: '2026/d1' } }]
  };
}

function input() {
  return {
    workspace: {
      schemaVersion: 1, workspaceId: 'w1', activeCompanyId: A, keys: { wrappedByPassword: 'SECRETKEY' }, betaToken: 'beta-123',
      companies: [{ id: A, name: 'Biela Orlica', folderId: 'drive-folder-a' }, { id: B, name: 'Druhá', folderId: 'drive-folder-b' }, { id: 'gone', name: 'Zrušená', deleted: true }]
    },
    companies: [root(A, 'Biela Orlica s.r.o.', '36123455'), root(B, 'Druhá s.r.o.', '51234564')],
    files: [{ companyId: A, id: 'f1', name: 'scan.pdf', type: 'application/pdf', pages: [{ text: 'Faktúra' }], bytes: bytes('%PDF-1.7 scan') }],
    archive: [{ companyId: A, key: '2026/d1', xml: bytes('<Invoice/>'), pdf: bytes('%PDF visual') }],
    missing: [{ companyId: B, kind: 'file', key: 'f9', reason: 'notUploaded' }]
  };
}

describe('move archive', () => {
  it('goes there and back unchanged', async () => {
    const zip = await buildMoveArchive(input(), ctx);
    const out = await read(zip);
    expect(out.manifest.format).toBe(MOVE_FORMAT);
    expect(out.manifest.createdAt).toBe(ctx.now);
    expect(out.workspace.companies.map(c => c.id)).toEqual([A, B]);
    const [a, b] = out.companies;
    expect(a.data.documents).toEqual(input().companies[0].documents);
    expect(a.data.contacts).toHaveLength(2);
    expect(a.files).toEqual([{ id: 'f1', name: 'scan.pdf', type: 'application/pdf', pages: [{ text: 'Faktúra' }], bytes: bytes('%PDF-1.7 scan') }]);
    expect(a.archive).toEqual([{ key: '2026/d1', xml: bytes('<Invoice/>'), pdf: bytes('%PDF visual') }]);
    expect(b.files).toEqual([]);
    expect(b.missing).toEqual([{ kind: 'file', key: 'f9', reason: 'notUploaded' }]);
    const summary = out.manifest.companies[0];
    expect(summary).toMatchObject({ id: A, ico: '36123455', schemaVersion: 1, files: 1, archive: 1, tombstones: 1 });
    expect(summary.counts).toMatchObject({ contacts: 1, documents: 1 });
    expect(out.manifest.collections).toEqual({ contacts: 1, documents: 1 });
    expect(out.manifest.excluded).toEqual([...MOVE_EXCLUDED]);
  });

  it('never carries secrets, sync keys, Drive folders or deleted companies', async () => {
    const zip = await buildMoveArchive(input(), ctx);
    const text = new TextDecoder().decode(zip);
    for (const secret of ['hunter22', 'pk_live_1', 'SECRETKEY', 'beta-123', 'drive-folder-a', 'Zrušená']) expect(text).not.toContain(secret);
    const entries = await readZip(zip);
    for (const [name, data] of entries) {
      const plain = new TextDecoder().decode(data);
      for (const secret of ['hunter22', 'pk_live_1', 'SECRETKEY', 'beta-123', 'drive-folder-a']) expect(plain, name).not.toContain(secret);
    }
    expect(stripSecrets(input().companies[0]).company.secrets).toBe(undefined);
    expect(input().companies[0].company.secrets).toBeTruthy();
  });

  it('refuses an archive with a changed byte, an extra or a missing entry', async () => {
    const entries = await readZip(await buildMoveArchive(input(), ctx));
    const rebuild = (change) => {
      const list = [...entries].map(([name, data]) => ({ name, data }));
      change(list);
      return buildZip(list, { time: ctx.time });
    };
    const changed = await rebuild(list => { const e = list.find(x => x.name.endsWith('data.json')); e.data = bytes(new TextDecoder().decode(e.data).replace('FA2026001', 'FA2026002')); });
    await expect(read(changed)).rejects.toMatchObject({ code: 'MOVE_DAMAGED' });
    const extra = await rebuild(list => list.push({ name: `companies/${A}/files/evil`, data: bytes('x') }));
    await expect(read(extra)).rejects.toMatchObject({ code: 'MOVE_DAMAGED' });
    const lost = await rebuild(list => list.splice(list.findIndex(x => x.name.endsWith('.xml')), 1));
    await expect(read(lost)).rejects.toMatchObject({ code: 'MOVE_DAMAGED' });

    const zip = await buildMoveArchive(input(), ctx);
    const broken = zip.slice();
    broken[200] ^= 0xff;
    await expect(read(broken)).rejects.toMatchObject({ code: 'MOVE_DAMAGED' });
  });

  it('refuses a foreign file, a newer format, a newer schema or an unknown collection', async () => {
    await expect(read(bytes('{"format":"we-invoice-backup"}'))).rejects.toMatchObject({ code: 'MOVE_FORMAT_UNKNOWN' });
    await expect(read(await buildZip([{ name: 'a.txt', data: 'x' }]))).rejects.toMatchObject({ code: 'MOVE_FORMAT_UNKNOWN' });
    const withManifest = async (patch) => {
      const entries = await readZip(await buildMoveArchive(input(), ctx));
      const manifest = { ...JSON.parse(new TextDecoder().decode(entries.get('manifest.json'))), ...patch };
      entries.set('manifest.json', bytes(JSON.stringify(manifest)));
      return buildZip([...entries].map(([name, data]) => ({ name, data })));
    };
    await expect(read(await withManifest({ format: 'other' }))).rejects.toMatchObject({ code: 'MOVE_FORMAT_UNKNOWN' });
    await expect(read(await withManifest({ version: 2 }))).rejects.toMatchObject({ code: 'MOVE_VERSION_NEWER' });

    // A collection no program knows yet, and the reader's list given
    // explicitly, so the test means the same in every program that shares it.
    const known = ['contacts', 'documents'];
    const newer = input();
    newer.companies[0] = { ...newer.companies[0], schemaVersion: 2, futureRecords: [{ id: 'r1' }] };
    const zip = await buildMoveArchive(newer, { ...ctx, collections: { futureRecords: 2 } });
    await expect(read(zip, { knownCollections: known })).rejects.toMatchObject({ code: 'MOVE_SCHEMA_NEWER' });
    await expect(read(zip, { schemaVersion: 2, knownCollections: known })).rejects.toMatchObject({ code: 'MOVE_SCHEMA_NEWER', details: { collections: ['futureRecords'] } });
    const out = await read(zip, { schemaVersion: 2, knownCollections: [...known, 'futureRecords'] });
    expect(out.companies[0].data.futureRecords).toEqual([{ id: 'r1' }]);
    expect(out.manifest.collections.futureRecords).toBe(2);
  });

  it('refuses secrets and a data root that is not whole, even with matching checksums', async () => {
    const entries = await readZip(await buildMoveArchive(input(), ctx));
    const withData = async (change) => {
      const name = `companies/${A}/data.json`;
      const data = JSON.parse(new TextDecoder().decode(entries.get(name)));
      change(data);
      const changed = new Map(entries);
      changed.set(name, bytes(JSON.stringify(data)));
      const manifest = JSON.parse(new TextDecoder().decode(changed.get('manifest.json')));
      manifest.entries[name] = { size: changed.get(name).length, sha256: await sha256Hex(changed.get(name)) };
      changed.set('manifest.json', bytes(JSON.stringify(manifest)));
      return buildZip([...changed].map(([n, d]) => ({ name: n, data: d })));
    };
    await expect(read(await withData(d => { d.company.secrets = { key: 'x' }; }))).rejects.toMatchObject({ code: 'MOVE_SECRETS_PRESENT' });
    await expect(read(await withData(d => { d.contacts = {}; }))).rejects.toMatchObject({ code: 'MOVE_DAMAGED' });
    await expect(read(await withData(d => { d.contacts.push({ name: 'no id' }); }))).rejects.toMatchObject({ code: 'MOVE_DAMAGED' });
    await expect(read(await withData(d => { d.companyId = B; }))).rejects.toMatchObject({ code: 'MOVE_DAMAGED' });
  });

  it('refuses ids that could leave their folder, an archive too large, and knows a sealed file', async () => {
    const bad = input();
    bad.files[0].id = '../../etc';
    await expect(buildMoveArchive(bad, ctx)).rejects.toMatchObject({ code: 'MOVE_BAD_KEY' });
    const badKey = input();
    badKey.archive[0].key = '2026/../d1';
    await expect(buildMoveArchive(badKey, ctx)).rejects.toMatchObject({ code: 'MOVE_BAD_KEY' });
    await expect(buildMoveArchive(input(), { ...ctx, maxBytes: 100 })).rejects.toMatchObject({ code: 'MOVE_TOO_LARGE' });
    expect(isSealedMove(bytes('WEMOVE-ENC 1 {}\nxxxx'))).toBe(true);
    expect(isSealedMove(await buildMoveArchive(input(), ctx))).toBe(false);
    await expect(read(bytes('WEMOVE-ENC 1 {}\nxxxx'))).rejects.toMatchObject({ code: 'MOVE_SEALED' });
  });
});
