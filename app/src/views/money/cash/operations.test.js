// Correcting the texts of a saved cash voucher over a memory store: the
// purpose, the party and its contact change and the change log keeps the
// old and new values; amount, date, kind, book, number and VAT are
// refused, and so are cancelled vouchers and vouchers of a document
// payment.
import { describe, it, expect } from 'vitest';
import { createStore, memoryAdapter } from '../../../store/index.js';
import { createCashBook, createVoucher, cancelVoucher, editVoucherText, voucherTextPatch, voucherEditBlock } from './operations.js';

async function setup() {
  const store = createStore({ adapter: memoryAdapter(), emitter: () => {} });
  await store.open();
  await store.createCompany({ name: 'Skusobna firma', series: [], vatMode: 'PAYER', vatPeriod: 'MONTH', icDph: 'SK2020123457' });
  const book = await createCashBook(store, { name: 'Hlavna', openingBalance: '500' });
  const contact = await store.insert('contacts', { kind: 'COMPANY', name: 'Papiernictvo Lipa s.r.o.', ico: '12345679', icDph: 'SK2021234567' });
  const voucher = await createVoucher(store, { bookId: book.id, kind: 'CASH_OUT', date: '2026-10-05', amount: '24.60', purpose: 'Papier', partner: { name: 'Lipa' } });
  return { store, book, contact, voucher };
}

const codeOf = (fn) => { try { fn(); } catch (e) { return e.code; } return null; };

describe('editing the texts of a cash voucher', () => {
  it('changes the purpose and the party and logs the old and new values', async () => {
    const { store, voucher } = await setup();
    const saved = await editVoucherText(store, voucher.id, { purpose: 'Papier do tlaciarne', partnerName: 'Papiernictvo Lipa' });
    expect(saved.lines[0].name).toBe('Papier do tlaciarne');
    expect(saved.seller.name).toBe('Papiernictvo Lipa');
    expect(saved).toMatchObject({ number: voucher.number, issueDate: '2026-10-05', kind: 'CASH_OUT', cashBookId: voucher.cashBookId });
    expect(saved.totals.payable).toBe(voucher.totals.payable);
    expect(saved.lines[0]).toMatchObject({ unitPrice: voucher.lines[0].unitPrice, vatCategory: voucher.lines[0].vatCategory });
    const [entry] = store.list('auditLog');
    expect(entry).toMatchObject({ action: 'UPDATE', entity: 'Document', entityId: voucher.id, reason: 'cash voucher text edited' });
    expect(entry.changes).toEqual([
      { field: 'purpose', from: 'Papier', to: 'Papier do tlaciarne' },
      { field: 'partner', from: 'Lipa', to: 'Papiernictvo Lipa' }
    ]);
  });

  it('links a contact: its name and ids go onto the voucher', async () => {
    const { store, voucher, contact } = await setup();
    const saved = await editVoucherText(store, voucher.id, { contactId: contact.id, partnerName: contact.name });
    expect(saved.contactId).toBe(contact.id);
    expect(saved.seller).toMatchObject({ contactId: contact.id, name: contact.name, ico: '12345679', icDph: 'SK2021234567' });
  });

  it('logs the old and new identifiers of the party when a contact of the same name is linked', async () => {
    const { store, book } = await setup();
    const own = await createVoucher(store, { bookId: book.id, kind: 'CASH_OUT', date: '2026-10-05', amount: '12', purpose: 'Obalky', partner: { name: 'Lipa', ico: '87654321' } });
    const lipa = await store.insert('contacts', { kind: 'COMPANY', name: 'Lipa', ico: '12345679', icDph: 'SK2020123457', address: { street: 'Hlavna 1', city: 'Nitra', zip: '94901', country: 'SK' } });
    const saved = await editVoucherText(store, own.id, { contactId: lipa.id, partnerName: 'Lipa' });
    expect(saved.seller).toMatchObject({ name: 'Lipa', ico: '12345679', icDph: 'SK2020123457' });
    const [entry] = store.list('auditLog');
    expect(entry.changes).toEqual([
      { field: 'partnerIco', from: '87654321', to: '12345679' },
      { field: 'partnerIcDph', from: null, to: 'SK2020123457' },
      { field: 'partnerAddress' }
    ]);
  });

  it('unlinks instead of linking a contact that is not there', async () => {
    const { store, voucher, contact } = await setup();
    await editVoucherText(store, voucher.id, { contactId: contact.id, partnerName: contact.name });
    const saved = await editVoucherText(store, voucher.id, { contactId: 'gone', partnerName: contact.name });
    expect(saved.contactId).toBeNull();
    expect(saved.seller).toMatchObject({ contactId: null, name: contact.name, ico: '12345679' });
  });

  it('writes nothing when nothing changed', async () => {
    const { store, voucher } = await setup();
    const same = await editVoucherText(store, voucher.id, { purpose: 'Papier', partnerName: 'Lipa', contactId: null });
    expect(same.updatedAt).toBe(voucher.updatedAt);
    expect(store.list('auditLog')).toHaveLength(0);
  });

  it.each([
    ['amount', '30'], ['issueDate', '2026-10-06'], ['date', '2026-10-06'], ['kind', 'CASH_IN'], ['cashBookId', 'other'],
    ['number', 'VPD20260099'], ['vat', 'S:23'], ['totals', {}], ['lines', []]
  ])('refuses a change of %s', async (field, value) => {
    const { store, voucher } = await setup();
    await expect(editVoucherText(store, voucher.id, { purpose: 'Iny', [field]: value })).rejects.toMatchObject({ code: 'CASH_VOUCHER_FIELD_LOCKED' });
    expect(store.get('documents', voucher.id).lines[0].name).toBe('Papier');
  });

  it('refuses a cancelled voucher', async () => {
    const { store, voucher } = await setup();
    await cancelVoucher(store, voucher.id);
    expect(voucherEditBlock(store.get('documents', voucher.id))).toBe('CASH_VOUCHER_CANCELLED');
    await expect(editVoucherText(store, voucher.id, { purpose: 'Iny' })).rejects.toMatchObject({ code: 'CASH_VOUCHER_CANCELLED' });
  });

  it('refuses the voucher of a document payment', async () => {
    const { store, book } = await setup();
    const paying = await createVoucher(store, {
      bookId: book.id, kind: 'CASH_IN', date: '2026-10-05', amount: '10', purpose: 'Uhrada FA1', paysDocId: 'doc-1', paymentId: 'pay-1'
    });
    expect(voucherEditBlock(paying)).toBe('CASH_VOUCHER_PAYMENT');
    await expect(editVoucherText(store, paying.id, { purpose: 'Iny' })).rejects.toMatchObject({ code: 'CASH_VOUCHER_PAYMENT' });
  });

  it('refuses an empty purpose', async () => {
    const { store, voucher } = await setup();
    await expect(editVoucherText(store, voucher.id, { purpose: '  ' })).rejects.toMatchObject({ code: 'CASH_VOUCHER_PURPOSE_MISSING' });
  });

  it('keeps the IČ DPH of a voucher with VAT: another party with another IČ DPH is refused, a new name is not', async () => {
    const { store, book } = await setup();
    const rc = await createVoucher(store, {
      bookId: book.id, kind: 'CASH_OUT', date: '2026-10-05', amount: '300', purpose: 'Odpad', vat: 'AE', partner: { name: 'Zber', icDph: 'SK2021234567' }
    });
    const other = await store.insert('contacts', { kind: 'COMPANY', name: 'Iny odberatel s.r.o.', icDph: 'SK2020123457' });
    await expect(editVoucherText(store, rc.id, { contactId: other.id, partnerName: other.name })).rejects.toMatchObject({ code: 'CASH_VOUCHER_VAT_PARTNER' });
    expect(codeOf(() => voucherTextPatch(rc, { partnerName: '' }))).toBeNull();
    expect(voucherTextPatch(rc, { partnerName: '' }).patch.seller).toMatchObject({ name: '', icDph: 'SK2021234567' });
    const renamed = await editVoucherText(store, rc.id, { partnerName: 'Zberne suroviny s.r.o.' });
    expect(renamed.seller).toMatchObject({ name: 'Zberne suroviny s.r.o.', icDph: 'SK2021234567' });
  });

  it('refuses a voucher with VAT in a closed VAT period, but not one without VAT', async () => {
    const { store, book, voucher } = await setup();
    const taxed = await createVoucher(store, { bookId: book.id, kind: 'CASH_OUT', date: '2026-10-05', amount: '123', purpose: 'Toner', vat: 'S:23', partner: { name: 'Lipa' } });
    await store.updateCompany({ closedPeriods: ['2026-10'] });
    await expect(editVoucherText(store, taxed.id, { purpose: 'Toner do tlaciarne', partnerName: 'Papiernictvo Lipa' }))
      .rejects.toMatchObject({ code: 'TAX_PERIOD_CLOSED', details: { period: '2026-10' } });
    expect(store.get('documents', taxed.id)).toMatchObject({ updatedAt: taxed.updatedAt, seller: { name: 'Lipa' } });
    expect(store.list('auditLog')).toHaveLength(0);
    const plain = await editVoucherText(store, voucher.id, { purpose: 'Papier do tlaciarne' });
    expect(plain.lines[0].name).toBe('Papier do tlaciarne');
  });
});
