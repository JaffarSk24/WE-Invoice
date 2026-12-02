// @vitest-environment happy-dom
// Saving an issued document again from the editor keeps the cash rounding
// it was issued with: the register, the PDF and the payment state read
// the stored totals, and an unrounded payable would leave one cent "to
// pay" on an invoice paid in full in cash. The documents are invented.
import { describe, it, expect, beforeEach } from 'vitest';
import { computeTotals } from '@we-invoice/core';
import { createStore, memoryAdapter } from '../../store/index.js';
import { resetPrefsCache } from '../../prefs.js';
import { COMPANY, CONTACT } from '../documents/fixtures.js';
import { newDraft } from './draft.js';
import { issueDraft, addPayment } from './actions.js';
import { editorActions } from './editor-actions.js';

const TODAY = '2026-10-18';
const settle = () => new Promise(resolve => setTimeout(resolve, 20));

async function setup({ roundingCash }) {
  const store = createStore({ adapter: memoryAdapter(), emitter: () => {} });
  await store.open();
  await store.createCompany(structuredClone({ ...COMPANY, defaults: { ...COMPANY.defaults, roundingCash } }));
  const contact = await store.insert('contacts', structuredClone(CONTACT));
  return { store, contact };
}

async function issueCash(store, contact) {
  const draft = newDraft({ kind: 'INVOICE', company: store.company(), contact, today: TODAY });
  const filled = { ...draft, paymentMethod: 'CASH', lines: [{ ...draft.lines[0], name: 'Konzultacia', qty: '1', unitPrice: '10.01', vatRate: '23', vatCategory: 'S' }] };
  return issueDraft(store, filled, { emit: () => {} });
}

function saveAgain(store, draft) {
  const actions = editorActions({ route: null, state: { draft, stored: true }, company: store.company(), save: async () => {}, showMissing: () => {}, onContactCreated: () => {} });
  const button = actions.buttons().find(b => b && b.id === 'editor-save');
  document.body.appendChild(button);
  button.click();
  return settle();
}

beforeEach(() => { document.body.innerHTML = ''; localStorage.clear(); resetPrefsCache(); });

describe('saving an issued cash invoice again', () => {
  it('keeps the cash rounding it was issued with', async () => {
    const { store, contact } = await setup({ roundingCash: true });
    const issued = await issueCash(store, contact);
    expect(issued.totals).toMatchObject({ gross: '12.31', rounding: '-0.01', payable: '12.30' });
    await addPayment(store, issued.id, { date: TODAY, amount: '12.30', method: 'CASH' });
    const doc = store.get('documents', issued.id);
    await saveAgain(store, { ...doc, note: 'Opravena poznamka' });
    expect(store.get('documents', issued.id)).toMatchObject({ note: 'Opravena poznamka', status: 'PAID', totals: { gross: '12.31', rounding: '-0.01', payable: '12.30' } });
  });

  it('drops the rounding when the payment method is no longer cash', async () => {
    const { store, contact } = await setup({ roundingCash: true });
    const issued = await issueCash(store, contact);
    await saveAgain(store, { ...issued, paymentMethod: 'TRANSFER' });
    expect(store.get('documents', issued.id).totals).toMatchObject({ rounding: '0.00', payable: '12.31' });
  });
});

describe('the cash rounding of a saved document', () => {
  it('keeps a rounding the document was issued with when the company does not round', async () => {
    const { store, contact } = await setup({ roundingCash: false });
    const plain = await issueCash(store, contact);
    // As a receipt of the stock sale is issued: rounded for cash whatever the setting.
    const issued = await store.update('documents', plain.id, { totals: computeTotals(plain, { cashRounding: true }) });
    expect(issued.totals.rounding).toBe('-0.01');
    await saveAgain(store, { ...issued, note: 'Pokladnicny predaj' });
    expect(store.get('documents', issued.id).totals).toMatchObject({ rounding: '-0.01', payable: '12.30' });
  });
});
