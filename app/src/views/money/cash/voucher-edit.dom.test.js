// @vitest-environment happy-dom
// Correcting a saved cash voucher from its actions dialog: the edit offers
// the purpose, the party and its contact only, stores them and logs the
// old and new values; a cancelled voucher and the voucher of a document
// payment offer no edit.
import { describe, it, expect, beforeEach } from 'vitest';
import { createStore, memoryAdapter } from '../../../store/index.js';
import { resetPrefsCache } from '../../../prefs.js';
import { createCashBook, createVoucher, cancelVoucher } from './operations.js';
import { openVoucherActions } from './voucher-dialog.js';
import { fieldLabel } from '../../reports/audit.js';

async function setup() {
  const store = createStore({ adapter: memoryAdapter(), emitter: () => {} });
  await store.open();
  await store.createCompany({ name: 'Skusobna firma', series: [], vatMode: 'NONPAYER' });
  await store.insert('contacts', { kind: 'COMPANY', name: 'Papiernictvo Lipa s.r.o.', ico: '12345679' });
  const book = await createCashBook(store, { name: 'Hlavna', openingBalance: '200' });
  const voucher = await createVoucher(store, { bookId: book.id, kind: 'CASH_OUT', date: '2026-10-05', amount: '24.60', purpose: 'Papier', partner: { name: 'Lipa' } });
  return { store, book, voucher };
}

const modal = () => document.querySelector('.modal-content');
const button = (label) => [...modal().querySelectorAll('.modal-actions button')].find(b => b.textContent === label);
const field = (label) => [...modal().querySelectorAll('.field')].find(f => f.querySelector('label')?.textContent.startsWith(label));
const input = (label) => field(label).querySelector('input, select');
const type = (el, value) => { el.value = value; el.dispatchEvent(new Event('input')); el.dispatchEvent(new Event('change')); };
const settle = () => new Promise(resolve => setTimeout(resolve, 20));

beforeEach(() => { document.body.innerHTML = ''; localStorage.clear(); resetPrefsCache(); });

describe('editing a cash voucher in its dialog', () => {
  it('offers the texts only and stores them with a change log entry', async () => {
    const { store, voucher } = await setup();
    openVoucherActions(voucher.id);
    button('Edit text').click();
    expect(modal().querySelector('h3').textContent).toBe(`Edit voucher ${voucher.number}`);
    expect(field('Amount')).toBeUndefined();
    expect(field('Date')).toBeUndefined();
    expect(field('VAT')).toBeUndefined();
    expect(input('Purpose').value).toBe('Papier');
    expect(input('Paid to').value).toBe('Lipa');
    expect(modal().textContent).toContain('cancel the voucher and enter it again');
    type(input('Purpose'), 'Papier do tlaciarne');
    const search = modal().querySelector('input[role="combobox"]');
    type(search, 'Lipa');
    await settle();
    modal().querySelector('.ac-list li').dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true }));
    expect(input('Paid to').value).toBe('Papiernictvo Lipa s.r.o.');
    button('Save').click();
    await settle();
    const saved = store.get('documents', voucher.id);
    expect(saved.lines[0].name).toBe('Papier do tlaciarne');
    expect(saved.seller).toMatchObject({ name: 'Papiernictvo Lipa s.r.o.', ico: '12345679' });
    expect(saved.totals.payable).toBe('24.60');
    expect(store.list('auditLog')[0].changes).toEqual([
      { field: 'purpose', from: 'Papier', to: 'Papier do tlaciarne' },
      { field: 'partner', from: 'Lipa', to: 'Papiernictvo Lipa s.r.o.' },
      { field: 'partnerIco', from: null, to: '12345679' }
    ]);
    expect(['partnerIco', 'partnerDic', 'partnerIcDph', 'partnerAddress'].map(fieldLabel)).toEqual(['Party company ID', 'Party tax ID', 'Party VAT ID', 'Party address']);
  });

  it('keeps the dialog open without a purpose', async () => {
    const { store, voucher } = await setup();
    openVoucherActions(voucher.id);
    button('Edit text').click();
    type(input('Purpose'), '');
    button('Save').click();
    await settle();
    expect(field('Purpose').querySelector('.field-error').textContent).toBe('Enter the purpose.');
    expect(store.get('documents', voucher.id).lines[0].name).toBe('Papier');
  });

  it('keeps the dialog and what was typed when the save is refused, and says why on the form', async () => {
    const { store, book } = await setup();
    const rc = await createVoucher(store, { bookId: book.id, kind: 'CASH_OUT', date: '2026-10-05', amount: '300', purpose: 'Odpad', vat: 'AE', partner: { name: 'Zber', icDph: 'SK2021234567' } });
    await store.insert('contacts', { kind: 'COMPANY', name: 'Iny odberatel s.r.o.', icDph: 'SK2020123457' });
    openVoucherActions(rc.id);
    button('Edit text').click();
    type(input('Purpose'), 'Odpad z dielne');
    type(modal().querySelector('input[role="combobox"]'), 'Iny');
    await settle();
    modal().querySelector('.ac-list li').dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true }));
    button('Save').click();
    await settle();
    expect(modal()).not.toBeNull();
    expect(input('Purpose').value).toBe('Odpad z dielne');
    expect(input('Paid to').value).toBe('Iny odberatel s.r.o.');
    const error = modal().querySelector('.voucher-edit-error');
    expect(error.hidden).toBe(false);
    expect(error.textContent).toContain('IČ DPH');
    expect(store.get('documents', rc.id)).toMatchObject({ updatedAt: rc.updatedAt, seller: { name: 'Zber' } });
  });

  it('offers neither edit nor cancel for a cancelled voucher', async () => {
    const { store, voucher } = await setup();
    await cancelVoucher(store, voucher.id);
    openVoucherActions(voucher.id);
    expect(button('Edit text')).toBeUndefined();
    expect(button('Cancel')).toBeUndefined();
  });

  it('offers no edit for the voucher of a document payment', async () => {
    const { store, book } = await setup();
    const paying = await createVoucher(store, { bookId: book.id, kind: 'CASH_IN', date: '2026-10-05', amount: '10', purpose: 'Uhrada FA1', paysDocId: 'doc-1', paymentId: 'pay-1' });
    openVoucherActions(paying.id);
    expect(button('Edit text')).toBeUndefined();
    expect(button('Cancel')).toBeDefined();
  });
});
