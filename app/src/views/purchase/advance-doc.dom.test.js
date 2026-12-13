// @vitest-environment happy-dom
// A received final invoice of a supplier that sent an advance tax document: the review offers the document, links it on request and can undo the link.
import { describe, it, expect, beforeEach, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { setLanguage } from '../../i18n/index.js';
import { createStore, memoryAdapter } from '../../store/index.js';
import { setPref } from '../../prefs.js';
import { renderReview } from './review-view.js';
import { intakeFile } from './intake.js';

const read = (p) => readFileSync(`${process.cwd()}/tests/fixtures/inbox/${p}`, 'utf8');
const { company } = JSON.parse(read('cases.json'));
const today = '2026-10-18';
const flush = () => new Promise(r => setTimeout(r, 0));
const reader = (text) => async () => ({ kind: 'PDF', found: { xml: [], qr: [], text, ocrText: '' }, pages: [[]], canvases: [] });
const file = (name) => ({ name, type: 'application/xml', size: 3, arrayBuffer: async () => new TextEncoder().encode('<x/>').buffer });

let store;
let root;
beforeAll(async () => { await setLanguage('sk'); });
beforeEach(async () => {
  setPref('demo', false);
  store = createStore({ adapter: memoryAdapter(), emitter: () => {} });
  await store.open();
  await store.createCompany({ ...company });
  document.body.innerHTML = '';
  root = document.createElement('main');
  document.body.append(root);
  window.location.hash = '#/inbox';
});

async function finalInvoice() {
  const doc = (await intakeFile(file('fa.xml'), { store, today, readFile: reader(read('text/sk-invoice-simple.txt')) })).doc;
  return store.update('documents', doc.id, { status: 'PROCESSED' });
}

// An advance tax document of the same supplier, issued before the final invoice.
async function advanceTaxDoc(invoice, extra = {}) {
  const { id, createdAt, updatedAt, inbox, ...fields } = invoice;
  void id; void createdAt; void updatedAt; void inbox;
  return store.insert('documents', { ...fields, kind: 'RECEIVED_ADVANCE_TAX_DOC', number: 'DZ2026001', status: 'PROCESSED', issueDate: '2026-09-01', links: [], payments: [], inbox: null, attachments: [], ...extra });
}

describe('advance tax document on a received final invoice', () => {
  it('offers the document of the supplier, links it and undoes the link', async () => {
    const doc = await finalInvoice();
    const advance = await advanceTaxDoc(doc);
    const other = await advanceTaxDoc(doc, { number: 'DZ-OTHER', seller: { name: 'Iná firma s.r.o.', ico: '35757442', dic: null, icDph: null } });
    renderReview(root, { id: doc.id, route: 'received', ctx: {} });
    expect(root.querySelector('[data-advance="tax-docs"]').textContent).toContain('prepojte');
    root.querySelector('[data-action="link-advance-doc"]').click();
    const choice = document.querySelector('#advance-doc-choice');
    expect([...choice.options].map(o => o.value)).toEqual([advance.id]);
    expect(other.id).not.toBe(advance.id);
    document.querySelectorAll('.modal-actions button')[1].click();
    await flush();
    expect(store.get('documents', doc.id).links).toEqual([{ kind: 'ADVANCE_DEDUCTION', docId: advance.id }]);
    document.body.innerHTML = '';
    root = document.createElement('main');
    document.body.append(root);
    renderReview(root, { id: doc.id, route: 'received', ctx: {} });
    const panel = root.querySelector('[data-advance="tax-docs"]');
    expect(panel.textContent).toContain('DZ2026001');
    expect(panel.querySelector('[data-action="link-advance-doc"]')).toBe(null);
    panel.querySelector('[data-action="unlink-advance-doc"]').click();
    await flush();
    expect(store.get('documents', doc.id).links).toEqual([]);
  });
  it('shows nothing when the supplier sent no advance tax document', async () => {
    const doc = await finalInvoice();
    renderReview(root, { id: doc.id, route: 'received', ctx: {} });
    expect(root.querySelector('[data-advance="tax-docs"]')).toBe(null);
  });
});
