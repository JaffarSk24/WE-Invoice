// @vitest-environment happy-dom
// A VRP2 receipt for the cash payment of an own invoice: dropped into the
// Inbox it goes onto that payment and is kept with the invoice instead of
// becoming an expense; loaded in the eKasa window it fills the ID and OKP.
import { describe, it, expect, beforeEach, beforeAll } from 'vitest';
import { setLanguage, t } from '../../i18n/index.js';
import { createStore, memoryAdapter } from '../../store/index.js';
import { setPref } from '../../prefs.js';
import { intakeFile } from '../purchase/intake.js';
import { receiptPicker, keepReceiptFile } from './payments/ekasa-receipt-picker.js';
import { textField } from '../../components/fields.js';

const ID = 'V-11A319BD652C4E16A319BD652C1E1658';
const OKP = '0534b95b-f385387c-fcdb650d-22d20461-4c38ea89';
const company = { name: 'White Eagles & Co. s. r. o.', legalForm: 'SRO', taxpayerType: 'PO', ico: '57098581', dic: '2122566292', vatMode: 'NONPAYER', bankAccounts: [], series: [] };
const answer = { receiptId: ID, okp: OKP, issuedAt: '2026-11-03T13:29:13.000Z', seller: { name: company.name, ico: company.ico, dic: company.dic, icDph: null }, items: [], totals: { total: '400', vat: {} } };
const transport = (data = answer) => ({
  gatewayUrl: (p) => `https://gw${p}`,
  http: async () => ({ ok: true, status: 200, json: async () => data })
});
const found = { xml: [], qr: [ID], text: `ID dokladu: ${ID}\nOKP: ${OKP}`, ocrText: '' };
const reader = async () => ({ kind: 'PDF', found, pages: [[]], canvases: [] });
const pdf = { name: 'blok k fakture 20260044.pdf', type: 'application/pdf', size: 5, arrayBuffer: async () => new TextEncoder().encode('%PDF-').buffer };
const cash = (id, amount, date) => ({ id, date, amount, currency: 'EUR', method: 'CASH', source: 'CASH', bankTxId: null, cashBookId: null, ekasaReceiptId: null, ekasaOkp: null, note: null });

let store;
beforeAll(async () => { await setLanguage('sk'); });
beforeEach(async () => {
  setPref('demo', false);
  document.body.innerHTML = '';
  store = createStore({ adapter: memoryAdapter(), emitter: () => {} });
  await store.open();
  await store.createCompany({ ...company });
});

async function invoice(number, payments) {
  return store.insert('documents', {
    kind: 'INVOICE', number, status: 'PAID', currency: 'EUR', issueDate: '2026-11-03', dueDate: '2026-11-03', paymentMethod: 'CASH',
    buyer: { name: 'Odberateľ s.r.o.' }, lines: [], payments, attachments: [], links: [],
    totals: { net: '400.00', vat: '0.00', gross: '400.00', payable: '400.00' }
  });
}

describe('own eKasa receipts', () => {
  it('puts a receipt dropped into the Inbox onto the cash payment of its invoice', async () => {
    const doc = await invoice('20260044', [cash('p1', '400.00', '2026-11-03')]);
    await invoice('20260045', [cash('p2', '120.00', '2026-11-03')]);
    const result = await intakeFile(pdf, { store, transport: transport(), today: '2026-12-01', readFile: reader });
    expect(result.doc).toBe(null);
    expect(result.receipt.linked.doc.number).toBe('20260044');
    const saved = store.get('documents', doc.id);
    expect(saved.payments[0]).toMatchObject({ ekasaReceiptId: ID, ekasaOkp: OKP });
    expect(saved.attachments.map(a => a.name)).toEqual([pdf.name]);
    expect(store.list('documents').filter(d => d.status === 'TO_PROCESS')).toEqual([]);
  });

  it('says so when no payment or several payments fit, and writes nothing', async () => {
    const none = await intakeFile(pdf, { store, transport: transport(), today: '2026-12-01', readFile: reader, offerReceiptPayment: async () => false });
    expect(none.receipt).toMatchObject({ linked: null, candidates: 0 });
    await invoice('1', [cash('a', '400.00', '2026-11-03')]);
    await invoice('2', [cash('b', '400.00', '2026-11-03')]);
    const two = await intakeFile(pdf, { store, transport: transport(), today: '2026-12-01', readFile: reader, offerReceiptPayment: async () => false });
    expect(two.receipt).toMatchObject({ linked: null, candidates: 2 });
    expect(store.list('documents').every(d => d.payments.every(p => !p.ekasaReceiptId))).toBe(true);
  });

  it('keeps a supplier receipt from VRP2 an expense of the Inbox', async () => {
    const supplier = { ...answer, seller: { name: 'Dodávateľ s.r.o.', ico: '36987123', dic: '2055667702', icDph: null }, items: [{ name: 'Tovar', qty: '1', price: '400', vatRate: '0' }] };
    const result = await intakeFile(pdf, { store, transport: transport(supplier), today: '2026-12-01', readFile: reader });
    expect(result.receipt).toBeUndefined();
    expect(result.doc).toMatchObject({ kind: 'EXPENSE_RECEIPT', status: 'TO_PROCESS' });
  });

  it('fills the eKasa window from the receipt file and keeps the file with the invoice', async () => {
    const doc = await invoice('20260044', [cash('p1', '400.00', '2026-11-03')]);
    const receipt = textField({ label: 'ID' });
    const okp = textField({ label: 'OKP' });
    const picker = receiptPicker({ payment: doc.payments[0], company, receipt, okp, transport: transport(), read: async (file, opts) => {
      const { readReceiptFile } = await import('./payments/ekasa-receipt-file.js');
      return readReceiptFile(file, { ...opts, readFile: reader });
    } });
    document.body.append(picker.el);
    const input = picker.el.querySelector('input[type="file"]');
    Object.defineProperty(input, 'files', { value: [pdf], configurable: true });
    input.dispatchEvent(new Event('change'));
    await new Promise(r => setTimeout(r, 20));
    expect(receipt.input.value).toBe(ID);
    expect(okp.input.value).toBe(OKP);
    expect(picker.el.textContent).toContain(t('bank.ekasa.fileFound', { amount: '', time: '' }).split(':')[0]);
    await keepReceiptFile(doc.id, 'p1', picker, { ekasaReceiptId: ID, ekasaOkp: OKP });
    const saved = store.get('documents', doc.id);
    expect(saved.payments[0].ekasaReceiptId).toBe(ID);
    expect(saved.attachments).toHaveLength(1);
  });
});
