// @vitest-environment happy-dom
// The checks of before-issue.js run before every way a document gets its
// number (the editor, a recurring invoice, a quick sale): what a check
// brings in is counted before the number is chosen, and a check that
// refuses leaves nothing stored and no number used.
import { describe, it, expect, afterEach } from 'vitest';
import { onBeforeIssue } from './before-issue.js';
import { newDraft } from '../editor/draft.js';
import { issueDraft } from '../editor/actions.js';
import { issueGenerated, runRecurring } from '../recurring/runner.js';
import { COMPANY, CONTACT, memoryStore } from './fixtures.js';
import { createStore, memoryAdapter } from '../../store/index.js';
import { checkout } from '../stock/sale/checkout.js';

const TODAY = '2026-12-17';
const SERIES = [{ id: 'fa', name: '', kind: 'INVOICE', mask: '{YYYY}{N:4}', vsMask: null, reset: 'YEARLY', isDefault: true, counters: {} }];
// A document of the series stored meanwhile (by a check, another screen or the sync).
const issuedOf = (number) => ({ kind: 'INVOICE', status: 'ISSUED', seriesId: 'fa', number, vs: number, issueDate: TODAY, currency: 'EUR', lines: [] });
const refused = () => Object.assign(new Error('not checked'), { code: 'NOT_CHECKED' });

let off = [];
afterEach(() => { off.forEach(f => f()); off = []; });

async function invoiceSetup() {
  const { store } = await memoryStore({ company: { ...structuredClone(COMPANY), series: structuredClone(SERIES) } });
  await store.insert('documents', issuedOf('20260001'));
  const contact = await store.insert('contacts', structuredClone(CONTACT));
  const draft = newDraft({ kind: 'INVOICE', company: store.company(), contact, today: TODAY });
  draft.lines[0] = { ...draft.lines[0], name: 'Work', qty: '1', unitPrice: '100' };
  return { store, contact, draft };
}

describe('the checks before a number is given', () => {
  it('count what a check brought in before the editor chooses the number', async () => {
    const { store, draft } = await invoiceSetup();
    const kinds = [];
    off.push(onBeforeIssue(async (s, { kind }) => { kinds.push(kind); await s.insert('documents', issuedOf('20260002')); }));
    const issued = await issueDraft(store, draft, { emit: () => {} });
    expect(kinds).toEqual(['INVOICE']);
    expect(issued.number).toBe('20260003');
  });

  it('give one number when the same draft is issued twice while a check runs', async () => {
    const { store, draft } = await invoiceSetup();
    await store.insert('documents', { ...draft });
    let release;
    off.push(onBeforeIssue(() => new Promise(r => { release = release || r; if (release !== r) r(); })));
    const first = issueDraft(store, draft, { emit: () => {} });
    const second = issueDraft(store, draft, { emit: () => {} });
    const again = await second;
    release();
    const once = await first;
    const stored = store.list('documents').filter(d => d.id === draft.id);
    expect(stored).toHaveLength(1);
    expect([once.number, again.number]).toEqual(['20260002', '20260002']);
    const next = newDraft({ kind: 'INVOICE', company: store.company(), contact: store.list('contacts')[0], today: TODAY });
    next.lines[0] = { ...next.lines[0], name: 'Work', qty: '1', unitPrice: '10' };
    off.forEach(f => f());
    off = [];
    expect((await issueDraft(store, next, { emit: () => {} })).number).toBe('20260003');
  });

  it('issue the draft as it is after the checks, with what was typed meanwhile', async () => {
    const { store, draft } = await invoiceSetup();
    off.push(onBeforeIssue(async () => {}));
    const typed = { ...draft, lines: [{ ...draft.lines[0], name: 'Corrected work', unitPrice: '120' }] };
    const issued = await issueDraft(store, draft, { emit: () => {}, latest: async () => typed });
    expect(issued.lines[0]).toMatchObject({ name: 'Corrected work', unitPrice: '120' });
  });

  it('stop the issue when another company was opened during the checks', async () => {
    const { store, draft } = await invoiceSetup();
    const before = store.list('documents').length;
    const real = store.company.bind(store);
    off.push(onBeforeIssue(async (s) => { s.company = () => ({ ...real(), id: 'another' }); }));
    await expect(issueDraft(store, draft, { emit: () => {} })).rejects.toMatchObject({ code: 'ISSUE_COMPANY_CHANGED' });
    store.company = real;
    expect(store.list('documents')).toHaveLength(before);
  });

  it('go on after a number a check names as taken elsewhere, never into the hole before it', async () => {
    const { store, draft } = await invoiceSetup();
    const plain = await issueDraft(store, { ...draft }, { emit: () => {} });
    expect(plain.number).toBe('20260002');
    off.push(onBeforeIssue(async () => ({ taken: ['20260007'] })));
    const next = newDraft({ kind: 'INVOICE', company: store.company(), contact: store.list('contacts')[0], today: TODAY });
    next.lines[0] = { ...next.lines[0], name: 'Work', qty: '1', unitPrice: '10' };
    expect((await issueDraft(store, next, { emit: () => {} })).number).toBe('20260008');
  });

  it('leave nothing stored and no number used when one refuses in the editor', async () => {
    const { store, draft } = await invoiceSetup();
    const before = store.list('documents').length;
    const series = structuredClone(store.company().series);
    off.push(onBeforeIssue(async () => { throw refused(); }));
    await expect(issueDraft(store, draft, { emit: () => {} })).rejects.toMatchObject({ code: 'NOT_CHECKED' });
    expect(store.list('documents')).toHaveLength(before);
    expect(store.company().series).toEqual(series);
  });

  it('leave a recurring invoice a draft when one refuses, and number it after what one brought in otherwise', async () => {
    const { store, contact, draft } = await invoiceSetup();
    const stop = onBeforeIssue(async () => { throw refused(); });
    const failed = await issueGenerated(store, draft, contact);
    expect(failed).toEqual({ document: draft, error: 'NOT_CHECKED' });
    stop();
    off.push(onBeforeIssue(async (s) => { await s.insert('documents', issuedOf('20260002')); }));
    const done = await issueGenerated(store, draft, contact);
    expect(done.error).toBeNull();
    expect(done.document.number).toBe('20260003');
  });

  it('stop the recurring run, with nothing stored, when another company was opened during the checks', async () => {
    const { store, contact } = await invoiceSetup();
    const template = await store.insert('recurringTemplates', { name: 'Hosting', frequency: 'MONTH', interval: 1, firstRun: '2026-10-05', nextRun: '2026-10-05', active: true, issueMode: 'ISSUE', history: [], generatedCount: 0, docTemplate: { kind: 'INVOICE', contactId: contact.id, lines: [{ id: 'l', kind: 'ITEM', name: 'Hosting', qty: '1', unitPrice: '10', priceType: 'NET', vatCategory: 'S', vatRate: '23' }] } });
    const before = store.list('documents').length;
    const real = store.company.bind(store);
    off.push(onBeforeIssue(async (s) => { s.company = () => ({ ...real(), id: 'another' }); }));
    const result = await runRecurring({ store, today: '2026-11-05' });
    store.company = real;
    expect(result.errors).toEqual([{ templateId: template.id, code: 'ISSUE_COMPANY_CHANGED' }]);
    expect(result.created).toEqual([]);
    expect(store.list('documents')).toHaveLength(before);
    expect(store.get('recurringTemplates', template.id)).toMatchObject({ nextRun: '2026-10-05', generatedCount: 0 });
  });

  it('run for a quick sale with the kind it issues, and stop it when one refuses', async () => {
    const store = createStore({ adapter: memoryAdapter(), emitter: () => {} });
    await store.open();
    await store.createCompany({ name: 'Alfa, s. r. o.', legalForm: 'SRO', taxpayerType: 'PO', vatMode: 'PAYER', accountingMode: 'NONE', icDph: 'SK2020000004', defaults: { currency: 'EUR', language: 'sk' }, series: [] });
    const item = await store.insert('items', { name: 'Montáž', unit: { code: 'HUR', label: 'h' }, price: '30', priceType: 'NET', vatCategory: 'S', vatRate: '23', currency: 'EUR', stockTracked: false });
    const kinds = [];
    const stop = onBeforeIssue(async (s, { kind }) => { kinds.push(kind); throw refused(); });
    await expect(checkout([{ item, qty: '1' }], { method: 'CASH' })).rejects.toMatchObject({ code: 'NOT_CHECKED' });
    expect(kinds).toEqual(['SALES_RECEIPT']);
    expect(store.list('documents')).toHaveLength(0);
    stop();
    const sold = await checkout([{ item, qty: '1' }], { method: 'CASH' });
    expect(sold.document.number).toMatch(/0001$/);
  });
});
