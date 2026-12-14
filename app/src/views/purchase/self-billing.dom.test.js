// @vitest-environment happy-dom
// A self-billed invoice (faktúra vyhotovená odberateľom) typed in by hand:
// the customer made it out for the company, so the form names the party a
// customer, the company becomes the seller, the customer's own number is
// kept, and the document is a sale listed with the issued invoices. Names
// and numbers are invented.
import { describe, it, expect, beforeEach, beforeAll } from 'vitest';
import { documentStatus, companySnapshot, matchBankTx, withImportKeys, draftFromRecognition, emptyRecognition } from '@we-invoice/core';
import { setLanguage, t } from '../../i18n/index.js';
import { createStore, memoryAdapter } from '../../store/index.js';
import { setPref } from '../../prefs.js';
import { renderReview } from './review-view.js';
import { applyValues, valuesOf, validateValues } from './review-values.js';
import { saveDocument } from './review-actions.js';
import { routeForKind } from '../documents/kinds.js';

const COMPANY = { name: 'Vzorová firma s. r. o.', ico: '35757442', dic: '2021234567', vatMode: 'NONPAYER', series: [],
  address: { street: 'Hlavná 1', city: 'Bratislava', zip: '81101', country: 'SK' },
  bankAccounts: [{ id: 'acc', name: 'Banka', iban: 'SK3911000000002900123456', bic: 'TATRSKBX', currency: 'EUR', isDefault: true }] };
const flush = () => new Promise(r => setTimeout(r, 0));

let store;
let root;
beforeAll(async () => { await setLanguage('sk'); });
beforeEach(async () => {
  setPref('demo', false);
  store = createStore({ adapter: memoryAdapter(), emitter: () => {} });
  await store.open();
  await store.createCompany(COMPANY);
  document.body.innerHTML = '';
  root = document.createElement('main');
  document.body.append(root);
  window.location.hash = '#/received';
});

const field = (name) => root.querySelector(`[data-field="${name}"] input, [data-field="${name}"] select, [data-field="${name}"] textarea, input[data-field="${name}"], select[data-field="${name}"]`);
function type(name, value) {
  const input = field(name);
  input.value = value;
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

describe('a self-billed invoice typed in by hand', () => {
  it('names the party a customer and stores a sale with the customer\'s number', async () => {
    renderReview(root, { id: 'new', route: 'received', ctx: {}, newKind: 'RECEIVED_INVOICE' });
    const kind = field('kind');
    expect([...kind.options].map(o => o.value)).toContain('SELF_BILLING');
    expect(root.querySelector('[data-section="supplier"] legend').textContent).toBe(t('purchase.section.supplier'));
    expect(root.querySelector('[data-self-billing]').hidden).toBe(true);
    type('kind', 'SELF_BILLING');
    expect(root.querySelector('[data-section="supplier"] legend').textContent).toBe(t('purchase.section.customer'));
    expect(root.querySelector('[data-field="supplierName"] label').textContent).toContain(t('purchase.field.customerName'));
    expect(root.querySelector('[data-self-billing]').hidden).toBe(false);
    expect(root.querySelector('.form-field[data-field="iban"], [data-field="iban"]').closest('[hidden]')).not.toBeNull();
    type('supplierName', 'Odberateľ Príklad s. r. o.');
    type('ico', '36835587');
    type('number', 'ODB/26/123/1');
    type('issueDate', '2026-02-28');
    type('dueDate', '2027-03-10');
    type('total', '11,67');
    root.querySelector('[data-action="save"]').click();
    await flush();
    await flush();
    const [saved] = store.list('documents');
    expect(saved).toEqual(expect.objectContaining({ kind: 'SELF_BILLING', status: 'ISSUED', number: 'ODB/26/123/1', seriesId: null, payee: null }));
    expect(saved.seller).toEqual(expect.objectContaining({ name: COMPANY.name, ico: COMPANY.ico }));
    expect(saved.buyer).toEqual(expect.objectContaining({ name: 'Odberateľ Príklad s. r. o.', ico: '36835587' }));
    expect(saved.totals.payable).toBe('11.67');
    const contact = store.get('contacts', saved.buyer.contactId);
    expect(contact).toEqual(expect.objectContaining({ name: 'Odberateľ Príklad s. r. o.', tags: ['customer'] }));
    expect(saved.contactId).toBe(contact.id);
    expect(documentStatus(saved, '2026-12-14')).toBe('ISSUED');
    expect(window.location.hash).toBe('#/invoices');
    expect(routeForKind('SELF_BILLING')).toBe('invoices');
  });

  it('turns a received document of the Inbox into a self-billed one and back', () => {
    const company = store.company();
    const doc = { kind: 'RECEIVED_INVOICE', status: 'TO_PROCESS', currency: 'EUR', lines: [], totals: null, payments: [],
      seller: { name: 'Odberateľ Príklad s. r. o.', ico: '36835587' }, buyer: companySnapshot(company) };
    const values = { ...valuesOf(doc), kind: 'SELF_BILLING', number: 'ODB-7', issueDate: '2026-02-28', total: '11.67', category: 'SERVICES' };
    const sale = applyValues(doc, values, { company });
    expect(sale.seller.ico).toBe(COMPANY.ico);
    expect(sale.buyer).toEqual(expect.objectContaining({ name: 'Odberateľ Príklad s. r. o.', ico: '36835587' }));
    expect(sale.expenseCategory).toBeNull();
    expect(valuesOf(sale).supplierName).toBe('Odberateľ Príklad s. r. o.');
    const back = applyValues(sale, { ...valuesOf(sale), kind: 'RECEIVED_INVOICE' }, { company });
    expect(back.seller.name).toBe('Odberateľ Príklad s. r. o.');
    expect(back.buyer.ico).toBe(COMPANY.ico);
  });

  it('is paid by money coming in from the customer, not by a payment going out', async () => {
    const doc = await store.insert('documents', { kind: 'SELF_BILLING', status: 'ISSUED', number: 'ODB-9', currency: 'EUR', issueDate: '2026-02-28', dueDate: '2026-03-10',
      seller: companySnapshot(store.company()), buyer: { name: 'Odberateľ Príklad s. r. o.', ico: '36835587' }, payments: [], lines: [],
      totals: { net: '11.67', vat: '0.00', gross: '11.67', payable: '11.67', breakdown: [] } });
    const [incoming, outgoing] = withImportKeys('acc', [
      { date: '2026-03-03', amount: '11.67', currency: 'EUR', counterpartyName: 'Odberateľ Príklad s. r. o.', message: 'ODB-9', ref: 'in1' },
      { date: '2026-03-03', amount: '-11.67', currency: 'EUR', counterpartyName: 'Odberateľ Príklad s. r. o.', message: 'ODB-9', ref: 'out1' }
    ]);
    expect(matchBankTx(incoming, [doc]).map(p => p.docId ?? p.documentId ?? p.doc?.id)).toContain(doc.id);
    expect(matchBankTx(outgoing, [doc])).toEqual([]);
  });

  it('opens an Inbox document the company issued with its buyer as the customer and keeps the buyer, not the company, on saving', async () => {
    const company = store.company();
    const customer = { contactId: null, name: 'Odberateľ Príklad s. r. o.', ico: '36835587', dic: null, icDph: null, address: { street: 'Vedľajšia 5', city: 'Košice', zip: '04001', country: 'SK' } };
    const doc = await store.insert('documents', { kind: 'RECEIVED_INVOICE', status: 'TO_PROCESS', currency: 'EUR', number: 'ODB-11', issueDate: '2026-02-28', lines: [], totals: null, payments: [],
      inbox: { needsConfirmation: true, fieldConfidence: {}, sources: {} },
      seller: { ...companySnapshot(company), contactId: 'c-own' }, buyer: customer });
    expect(valuesOf(doc).kind).toBe('RECEIVED_INVOICE');
    const values = valuesOf(doc, { company });
    expect(values).toEqual(expect.objectContaining({ kind: 'SELF_BILLING', supplierName: customer.name, ico: '36835587' }));
    renderReview(root, { id: doc.id, route: 'received', ctx: {} });
    expect(field('kind').value).toBe('SELF_BILLING');
    expect(field('supplierName').value).toBe(customer.name);
    const sale = applyValues(doc, { ...values, total: '11.67' }, { company });
    expect(sale.seller).toEqual(expect.objectContaining({ name: COMPANY.name, ico: COMPANY.ico, contactId: null }));
    expect(sale.buyer).toEqual(expect.objectContaining({ name: customer.name, ico: '36835587', address: customer.address }));
    expect(sale.buyer.contactId ?? null).toBeNull();
    expect(sale.contactId).toBeNull();
  });

  it('builds the customer from the typed fields alone when the kind switches sides', () => {
    const company = store.company();
    const supplier = { name: 'Dodávateľ Vzor a. s.', ico: '44556671', contactId: 'c-supplier', email: 'faktury@dodavatel.example', phone: '+421900000000', peppolId: '0245:44556671',
      address: { street: 'Skladová 9', city: 'Žilina', zip: '01001', country: 'SK' } };
    const doc = { kind: 'RECEIVED_INVOICE', status: 'PROCESSED', currency: 'EUR', contactId: 'c-supplier', lines: [], totals: null, payments: [], seller: supplier, buyer: companySnapshot(company) };
    const values = { ...valuesOf(doc), kind: 'SELF_BILLING', supplierName: 'Odberateľ Príklad s. r. o.', ico: '36835587', issueDate: '2026-02-28', total: '11.67' };
    const sale = applyValues(doc, values, { company });
    expect(sale.buyer).toEqual({ name: 'Odberateľ Príklad s. r. o.', ico: '36835587', dic: null, icDph: null, vatPayer: false });
    expect(sale.contactId).toBeNull();
    // And back: the supplier is typed again, the company's details do not stay on it.
    const back = applyValues({ ...sale, contactId: 'c-customer', buyer: { ...sale.buyer, contactId: 'c-customer', address: { city: 'Košice' } } },
      { ...valuesOf(sale), kind: 'RECEIVED_INVOICE', supplierName: 'Dodávateľ Vzor a. s.', ico: '44556671' }, { company });
    expect(back.seller).toEqual({ name: 'Dodávateľ Vzor a. s.', ico: '44556671', dic: null, icDph: null, vatPayer: false });
    expect(back.contactId).toBeNull();
    expect(back.buyer.ico).toBe(COMPANY.ico);
  });

  it('refuses the company itself as the customer of a self-billed invoice', () => {
    const company = { ...store.company(), vatMode: 'PAYER', icDph: 'SK2021234567' };
    const base = { kind: 'SELF_BILLING', supplierName: 'Ktokoľvek', issueDate: '2026-02-28', total: '10.00', currency: 'EUR' };
    expect(validateValues({ ...base, ico: '35 757 442' }, { company }).ico).toBe('purchase.error.ownCustomer');
    expect(validateValues({ ...base, icDph: 'sk2021234567' }, { company }).icDph).toBe('purchase.error.ownCustomer');
    expect(validateValues({ ...base, ico: '36835587' }, { company })).toEqual({});
    expect(validateValues({ ...base, kind: 'RECEIVED_INVOICE', ico: '35757442' }, { company }).ico).toBeUndefined();
    expect(t('purchase.error.ownCustomer')).toBe('Odberateľom nemôže byť vaša firma.');
  });

  it('refuses to switch a document with payments or advances between a purchase and a self-billed invoice', async () => {
    const company = store.company();
    const paid = await store.insert('documents', { kind: 'RECEIVED_INVOICE', status: 'PAID', currency: 'EUR', number: 'D-1', issueDate: '2026-02-01',
      seller: { name: 'Dodávateľ Vzor a. s.', ico: '44556671' }, buyer: companySnapshot(company), lines: [],
      totals: { net: '10.00', vat: '0.00', gross: '10.00', payable: '10.00', breakdown: [] }, payments: [{ id: 'p1', date: '2026-02-02', amount: '10.00', method: 'BANK' }] });
    const values = { ...valuesOf(paid), kind: 'SELF_BILLING', supplierName: 'Odberateľ Príklad s. r. o.', ico: '36835587' };
    await expect(saveDocument(store, paid, values, { today: '2026-12-14' })).rejects.toMatchObject({ code: 'SELF_BILLED_SWITCH_PAID' });
    const { id, createdAt, updatedAt, ...copy } = paid;
    void id; void createdAt; void updatedAt;
    const advanced = await store.insert('documents', { ...copy, number: 'D-2', payments: [], links: [{ kind: 'ADVANCE_PAID', docId: 'proforma-1', amount: '10.00' }] });
    await expect(saveDocument(store, advanced, { ...valuesOf(advanced), kind: 'SELF_BILLING', supplierName: 'Odberateľ Príklad s. r. o.', ico: '36835587' }, { today: '2026-12-14' }))
      .rejects.toMatchObject({ code: 'SELF_BILLED_SWITCH_PAID' });
    expect(store.get('documents', paid.id).kind).toBe('RECEIVED_INVOICE');
    // The same kind keeps saving with its payments.
    const kept = await saveDocument(store, paid, { ...valuesOf(paid), total: '10.00', note: 'Overené' }, { today: '2026-12-14' });
    expect(kept.noteInternal).toBe('Overené');
    expect(t('errors.SELF_BILLED_SWITCH_PAID')).toContain('Najprv ich odstráňte');
  });

  it('keeps the seller an earlier self-billed invoice was made out with', () => {
    const company = store.company();
    const earlier = { ...companySnapshot(company), name: 'Staré meno s. r. o.', address: { street: 'Stará 2', city: 'Nitra', zip: '94901', country: 'SK' } };
    const doc = { kind: 'SELF_BILLING', status: 'ISSUED', currency: 'EUR', number: 'ODB-3', issueDate: '2025-05-05', lines: [], totals: null, payments: [],
      seller: earlier, buyer: { name: 'Odberateľ Príklad s. r. o.', ico: '36835587', contactId: 'c-customer' }, contactId: 'c-customer' };
    const edited = applyValues(doc, { ...valuesOf(doc), total: '20.00', note: 'Oprava' }, { company });
    expect(edited.seller).toEqual(earlier);
    expect(edited.buyer.contactId).toBe('c-customer');
    expect(edited.contactId).toBe('c-customer');
  });

  it('suggests a self-billed invoice for an Inbox draft the company issued, and keeps an ordinary bill a purchase', () => {
    const company = store.company();
    const recognition = emptyRecognition('PDF');
    Object.assign(recognition.fields, { kind: 'RECEIVED_INVOICE', supplierName: COMPANY.name, ico: COMPANY.ico, buyerName: 'Odberateľ Príklad s. r. o.', buyerIco: '36835587',
      number: 'ODB-12', issueDate: '2026-02-28', total: '11.67', currency: 'EUR' });
    const draft = draftFromRecognition(recognition, { company, today: '2026-03-01' });
    expect(valuesOf(draft, { company })).toEqual(expect.objectContaining({ kind: 'SELF_BILLING', supplierName: 'Odberateľ Príklad s. r. o.', ico: '36835587' }));
    const sale = applyValues(draft, valuesOf(draft, { company }), { company });
    expect(sale.seller).toEqual(expect.objectContaining({ name: COMPANY.name, ico: COMPANY.ico }));
    expect(sale.buyer).toEqual(expect.objectContaining({ name: 'Odberateľ Príklad s. r. o.', ico: '36835587' }));
    const bill = emptyRecognition('PDF');
    Object.assign(bill.fields, { kind: 'RECEIVED_INVOICE', supplierName: 'Dodávateľ Vzor a. s.', ico: '44556671', buyerName: COMPANY.name, buyerIco: COMPANY.ico,
      number: 'D-12', issueDate: '2026-02-28', total: '11.67', currency: 'EUR' });
    const purchase = draftFromRecognition(bill, { company, today: '2026-03-01' });
    expect(purchase.buyer).toEqual(companySnapshot(company));
    expect(valuesOf(purchase, { company })).toEqual(expect.objectContaining({ kind: 'RECEIVED_INVOICE', supplierName: 'Dodávateľ Vzor a. s.' }));
  });

  it('keeps a credit note of the Inbox whose supplier is the company a credit note, says so, and offers no self-billed invoice', async () => {
    const company = store.company();
    const doc = await store.insert('documents', { kind: 'RECEIVED_CREDIT_NOTE', status: 'TO_PROCESS', currency: 'EUR', number: 'DOB-1', issueDate: '2026-02-28', lines: [], totals: null, payments: [],
      inbox: { needsConfirmation: true, fieldConfidence: {}, sources: {} },
      seller: companySnapshot(company), buyer: { name: 'Odberateľ Príklad s. r. o.', ico: '36835587' } });
    renderReview(root, { id: doc.id, route: 'inbox', ctx: {} });
    expect(field('kind').value).toBe('RECEIVED_CREDIT_NOTE');
    expect(root.querySelector('[data-notice="own-supplier"]').textContent).toContain(t('purchase.review.ownSupplier'));
  });

  it('keeps the e-invoice type code on the draft, and a copy of the company own invoice (380) is no self-billed one', () => {
    const company = store.company();
    const recognition = emptyRecognition('UBL');
    Object.assign(recognition.fields, { kind: 'RECEIVED_INVOICE', invoiceTypeCode: '380', supplierName: company.name, ico: company.ico, buyerName: 'Odberateľ Príklad s. r. o.', buyerIco: '36835587', number: 'FA-1', issueDate: '2026-03-01', total: '10.00' });
    const draft = draftFromRecognition(recognition, { company, today: '2026-03-01' });
    expect(draft.inbox.invoiceTypeCode).toBe('380');
    expect(valuesOf(draft, { company }).kind).toBe('RECEIVED_INVOICE');
    recognition.fields.invoiceTypeCode = '389';
    expect(valuesOf(draftFromRecognition(recognition, { company, today: '2026-03-01' }), { company }).kind).toBe('SELF_BILLING');
  });
});
