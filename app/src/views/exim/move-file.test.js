// The move file of the app: every live company with its attachments and
// Peppol archive, what could not be taken listed, the password seal that
// refuses a wrong password and a changed header, and the file name in
// local time.
import { describe, it, expect } from 'vitest';
import { exportMoveFile, openMoveFile, sealMoveArchive, moveFileName, localTimeWithOffset } from './move-file.js';

const A = '01a26bc6-5ff4-74b0-b3b1-861221d4f35b';
const B = '01a26bc6-5ff4-74b0-b3b1-861221d4f35c';
const bytes = (text) => new TextEncoder().encode(text);

function fakeStore() {
  const roots = {
    [A]: {
      schemaVersion: 1, companyId: A, company: { id: A, name: 'Biela Orlica s.r.o.', ico: '36123455', secrets: { smtpPassword: 'hunter22' } },
      documents: [
        { id: 'd1', attachments: [{ id: 'f1', name: 'scan.pdf' }, { id: 'f2', name: 'lost.pdf' }] },
        { id: 'd2', attachments: [{ id: 'p1', name: 'priloha.pdf', mime: 'application/pdf' }], peppol: { direction: 'IN', xmlFileId: '2026/d2', pdfFileId: '2026/d2' } },
        { id: 'd3', peppol: { direction: 'OUT', xmlFileId: '2026/d3' } }
      ]
    },
    [B]: { schemaVersion: 1, companyId: B, company: { id: B, name: 'Druhá s.r.o.' }, documents: [] }
  };
  return {
    workspace: { schemaVersion: 1, workspaceId: 'w', keys: { wrappedByPassword: 'K' }, companies: [{ id: A, name: 'Biela Orlica' }, { id: B, name: 'Druhá' }, { id: 'x', name: 'Zrušená', deleted: true }] },
    companies() { return this.workspace.companies.filter(c => !c.deleted); },
    async companyData(id) { return roots[id] || null; }
  };
}

const deps = {
  getFile: async (id) => (id === 'f1' ? { name: 'scan.pdf', type: 'application/pdf', bytes: bytes('%PDF scan'), pages: [{ text: 'x' }] } : null),
  archive: {
    readAttachment: async (companyId, id) => (id === 'p1' ? bytes('%PDF priloha') : null),
    readXml: async (companyId, key) => (key === '2026/d2' ? '<Invoice id="d2"/>' : null),
    readPdf: async () => { const e = new Error('offline'); e.code = 'PEPPOL_ARCHIVE_UNAVAILABLE'; throw e; }
  }
};

describe('move file', () => {
  it('takes every live company, its files and archive, and lists what is missing', async () => {
    const progress = [];
    const { bytes: file, missing, companies } = await exportMoveFile(fakeStore(), { deps, onProgress: p => progress.push(p.step) });
    expect(companies).toBe(2);
    expect(missing).toEqual([
      { companyId: A, kind: 'file', key: 'f2', reason: 'unavailable' },
      { companyId: A, kind: 'archive', key: '2026/d2.pdf', reason: 'drive_unreachable' },
      { companyId: A, kind: 'archive', key: '2026/d3.xml', reason: 'not_found' }
    ]);
    expect(progress).toEqual(['company', 'company', 'pack']);
    const out = await openMoveFile(file);
    const [a] = out.companies;
    expect(a.data.company.secrets).toBe(undefined);
    expect(a.files.map(f => [f.id, f.name])).toEqual([['f1', 'scan.pdf'], ['p1', 'priloha.pdf']]);
    expect(a.archive).toEqual([{ key: '2026/d2', xml: bytes('<Invoice id="d2"/>'), pdf: null }]);
    expect(out.manifest.companies[0].missing).toHaveLength(3);
    expect(out.manifest.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/);
    expect(new TextDecoder().decode(file)).not.toContain('hunter22');
  });

  it('refuses to export when a company cannot be read', async () => {
    const store = fakeStore();
    store.companyData = async () => null;
    await expect(exportMoveFile(store, { deps })).rejects.toMatchObject({ code: 'MOVE_COMPANY_UNREADABLE' });
  });

  it('seals with a password and refuses a wrong one or a changed header', async () => {
    const { bytes: zip } = await exportMoveFile(fakeStore(), { deps });
    const sealed = await sealMoveArchive(zip, 'heslo-12345', { iterations: 1000 });
    expect(new TextDecoder().decode(sealed.subarray(0, 14))).toBe('WEMOVE-ENC 1 {');
    expect(new TextDecoder().decode(sealed)).not.toContain('Biela Orlica');
    await expect(openMoveFile(sealed)).rejects.toMatchObject({ code: 'MOVE_PASSWORD_REQUIRED' });
    await expect(openMoveFile(sealed, 'zle-heslo-1')).rejects.toMatchObject({ code: 'MOVE_PASSWORD_WRONG' });
    const out = await openMoveFile(sealed, 'heslo-12345');
    expect(out.companies).toHaveLength(2);
    const header = new TextDecoder().decode(sealed.subarray(0, sealed.indexOf(10)));
    const changed = sealed.slice();
    changed.set(new TextEncoder().encode(header.replace('"iterations":1000', '"iterations":1001')));
    await expect(openMoveFile(changed, 'heslo-12345')).rejects.toMatchObject({ code: 'MOVE_PASSWORD_WRONG' });
    await expect(sealMoveArchive(zip, 'short')).rejects.toMatchObject({ code: 'BACKUP_PASSWORD_SHORT' });
  });

  it('names the file and stamps the time in local time', () => {
    const late = new Date('2026-12-31T23:30:00Z');
    expect(moveFileName(late)).toBe('presun-01-01-2027.wemove');
    expect(localTimeWithOffset(late)).toBe('2027-01-01T00:30:00+01:00');
    expect(localTimeWithOffset(new Date('2026-07-01T10:00:00Z'))).toBe('2026-07-01T12:00:00+02:00');
  });
});
