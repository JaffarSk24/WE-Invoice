// The company's own eKasa receipt dropped into the Inbox: onto the payment of its
// invoice, or offered as that payment, with eKasa answering or not; never an
// expense. Invented company, invoice and receipt.
import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { createStore, memoryAdapter } from '../../store/index.js';
import { intakeFile } from './intake.js';
import { retryLookups, applyEkasaAnswer } from './ekasa-queue.js';
import { candidatesFor } from '../../../../packages/core/payments/bank/match/candidates.js';
import { saveDocument, recordPayment } from './review-actions.js';
import { valuesOf } from './review-values.js';

const { company } = JSON.parse(readFileSync(new URL('../../../../tests/fixtures/inbox/cases.json', import.meta.url), 'utf8'));
const own = { ...company, dic: '2020123402' };
const today = '2027-02-01';
const T0 = new Date('2027-02-01T15:00:00Z');
const ID = 'V-0123456789ABCDEF0123456789ABCDEF';
const OKP = '0a1b2c3d-4e5f6071-8293a4b5-c6d7e8f9-01234567';
const PAPER = `ÚHRADA FAKTÚRY č. 0001\nPrenosná pokladnica\nDIČ: 2020123402\nKód pokladnice: 99920201234020001\n01.02.2027 15:39:31\nID dokladu: ${ID}\nOKP: ${OKP}\nČíslo faktúry: 2027001\nSPOLU NA ÚHRADU:  400,00 €`;
const ANSWER = { receiptId: ID, okp: OKP, issuedAt: '2027-02-01T14:39:31Z', seller: { name: own.name, ico: own.ico, dic: own.dic }, items: [], totals: { total: '400.00' } };
const file = () => ({ name: 'blok.pdf', type: 'application/pdf', size: 1, arrayBuffer: async () => new TextEncoder().encode('x').buffer });
const reader = (text = PAPER) => async () => ({ kind: 'PDF', found: { xml: [], qr: [ID], text, ocrText: '' }, pages: [[]], canvases: [] });
const gateway = (answer) => ({ gatewayUrl: p => p, http: async () => { if (!answer) throw new Error('network down'); return { status: 200, ok: true, json: async () => answer }; } });

let store;
beforeEach(async () => {
  store = createStore({ adapter: memoryAdapter(), emitter: () => {} });
  await store.open();
  await store.createCompany(own);
});

const invoice = (over = {}) => store.insert('documents', {
  kind: 'INVOICE', status: 'ISSUED', number: '2027001', vs: '2027001', currency: 'EUR', issueDate: today, dueDate: '2027-02-15', paymentMethod: 'CASH',
  lines: [], totals: { net: '400.00', vat: '0.00', gross: '400.00', payable: '400.00' }, payments: [], attachments: [], ...over
});
const paid = { id: 'p1', date: today, amount: '400.00', method: 'CASH', currency: 'EUR' };
const drop = (answer, offerReceiptPayment = async () => true, over = {}) => intakeFile(file(), { store, today, readFile: reader(), transport: gateway(answer), now: () => T0, offerReceiptPayment, ...over });
const expenses = () => store.list('documents').filter(d => d.kind === 'EXPENSE_RECEIPT');

describe.each([['eKasa answers', ANSWER], ['eKasa does not answer', null]])('own receipt, %s', (_, answer) => {
  it('is offered as the payment of the invoice it names and recorded once agreed', async () => {
    const doc = await invoice();
    const asked = [];
    const out = await drop(answer, async (found, d, about) => { asked.push([d.number, found.payment.amount, about.own]); return true; });
    expect(asked).toEqual([['2027001', '400.00', true]]);
    expect(out).toMatchObject({ doc: null, invoicePayment: { payment: { amount: '400.00' } } });
    const saved = store.get('documents', doc.id);
    expect(saved.status).toBe('PAID');
    expect(saved.payments).toHaveLength(1);
    expect(saved.payments[0]).toMatchObject({ amount: '400.00', method: 'CASH', date: today, ekasaReceiptId: ID, ekasaOkp: OKP });
    expect(saved.attachments.map(a => a.name)).toEqual(['blok.pdf']);
    expect(store.list('documents').filter(d => d.paysDocId === doc.id)).toHaveLength(1);
    expect(expenses()).toEqual([]);
    // The same file again is known.
    expect(await drop(answer)).toMatchObject({ doc: null, duplicateOf: doc.id });
  });

  it('goes onto the payment recorded before, without asking', async () => {
    const doc = await invoice({ status: 'PAID', payments: [paid] });
    let asked = 0;
    const out = await drop(answer, async () => { asked += 1; return true; });
    expect(asked).toBe(0);
    expect(out.receipt.linked.paymentId).toBe('p1');
    expect(store.get('documents', doc.id).payments).toEqual([expect.objectContaining({ id: 'p1', ekasaReceiptId: ID, ekasaOkp: OKP })]);
    expect(expenses()).toEqual([]);
  });

  it('is no expense when the user declines or no invoice has its number', async () => {
    const doc = await invoice();
    expect(await drop(answer, async () => false)).toMatchObject({ doc: null, receipt: { linked: null, candidates: 0 } });
    await store.update('documents', doc.id, { number: '2027009', vs: '2027009' });
    expect(await drop(answer)).toMatchObject({ doc: null, receipt: { linked: null, candidates: 0 } });
    expect(store.get('documents', doc.id).payments).toEqual([]);
    expect(expenses()).toEqual([]);
  });
});

describe.each([['eKasa answers', ANSWER], ['eKasa does not answer', null]])('a payment of the named invoice entered on another day, %s', (_, answer) => {
  it('is left to the user, the money is not recorded twice', async () => {
    const big = { net: '1000.00', vat: '0.00', gross: '1000.00', payable: '1000.00' };
    const doc = await invoice({ totals: big, payments: [{ ...paid, date: '2027-01-20' }] });
    let asked = 0;
    const out = await drop(answer, async () => { asked += 1; return true; });
    expect(asked).toBe(0);
    expect(out).toMatchObject({ doc: null, receipt: { linked: null, candidates: 1 } });
    expect(store.get('documents', doc.id).payments).toEqual([{ ...paid, date: '2027-01-20' }]);
    // A transfer of the same amount is another payment.
    await store.update('documents', doc.id, { payments: [{ ...paid, date: '2027-01-20', method: 'TRANSFER' }] });
    await drop(answer, async () => { asked += 1; return true; });
    expect(asked).toBe(1);
  });
});

describe('an old refund of the named invoice', () => {
  it('does not keep the receipt from being offered', async () => {
    await invoice({ payments: [{ ...paid, date: '2027-01-05', ekasaReceiptId: 'V-AAAA456789ABCDEF0123456789ABCDEF' }, { ...paid, id: 'p2', date: '2027-01-10', amount: '-400.00' }] });
    let asked = 0;
    await drop(null, async () => { asked += 1; return false; });
    expect(asked).toBe(1);
  });
});

describe('own receipt without eKasa', () => {
  it('confirms no payment when its amount was not read', async () => {
    await invoice({ status: 'PAID', payments: [paid] });
    const out = await drop(null, async () => true, { readFile: reader(PAPER.replace(/SPOLU.*/, '')) });
    expect(out).toMatchObject({ doc: null, receipt: { linked: null } });
  });

  it('is known from a scan whose text layer is only empty lines', async () => {
    await invoice();
    const scan = async () => ({ kind: 'PDF', found: { xml: [], qr: [ID], text: '\n', ocrText: PAPER }, pages: [[], []], canvases: [] });
    expect(await drop(null, async () => true, { readFile: scan })).toMatchObject({ doc: null, invoicePayment: { payment: { amount: '400.00' } } });
  });

  it('waits with the reason when nobody is there to answer, and a receipt of another register stays an expense', async () => {
    const out = await drop(null, null);
    expect(out.doc.inbox.warnings).toContain('OWN_EKASA_RECEIPT');
    const other = await intakeFile(file(), { store, today, transport: gateway(null), now: () => T0, offerReceiptPayment: async () => true,
      readFile: async () => ({ kind: 'PDF', found: { xml: [], qr: ['O-AAAA456789ABCDEF0123456789ABCDEF'], text: PAPER.replaceAll('2020123402', '2055667702').replace(ID, 'O-AAAA456789ABCDEF0123456789ABCDEF').replace(OKP, ''), ocrText: '' }, pages: [[]], canvases: [] }) });
    expect(other.doc.kind).toBe('EXPENSE_RECEIPT');
    expect(other.doc.inbox.warnings).not.toContain('OWN_EKASA_RECEIPT');
  });
});

describe('own receipt taken in with nobody there', () => {
  it.each([['eKasa answers', ANSWER], ['eKasa does not answer', null]])('waits with the reason and is never confirmed or paid as an expense, %s', async (_, answer) => {
    const { doc } = await drop(answer, null);
    const kept = store.get('documents', doc.id);
    expect(kept).toMatchObject({ status: 'TO_PROCESS', inbox: { ownReceipt: true } });
    expect(kept.inbox.warnings).toContain('OWN_EKASA_RECEIPT');
    await expect(saveDocument(store, kept, valuesOf(kept), { today })).rejects.toMatchObject({ code: 'OWN_EKASA_RECEIPT' });
    await expect(recordPayment(store, kept, { date: today, amount: '400.00', method: 'CASH' }, today)).rejects.toMatchObject({ code: 'OWN_EKASA_RECEIPT' });
    // Nor offered to a bank line or on the Payments screen, which lists the same candidates.
    const out = { amount: '-400.00', currency: 'EUR', date: today };
    const open = { ...kept, totals: { gross: '400.00', payable: '400.00' } };
    expect(candidatesFor(out, [open])).toEqual([]);
    expect(candidatesFor(out, [{ ...open, inbox: {} }])).toHaveLength(1);
    expect(store.get('documents', doc.id).status).toBe('TO_PROCESS');
  });
});

describe('a supplier receipt for a received invoice', () => {
  const SELLER = { name: 'Dodávateľ s.r.o.', ico: '36987123', dic: '2055667702' };
  const TEXT = PAPER.replaceAll('2020123402', '2055667702');
  const scan = () => intakeFile(file(), { store, today, readFile: reader(TEXT), transport: gateway({ ...ANSWER, seller: SELLER }), now: () => T0, offerReceiptPayment: async () => true });
  const received = (over = {}) => invoice({ kind: 'RECEIVED_INVOICE', status: 'PROCESSED', seller: SELLER, ...over });

  it('is offered by the invoice number it prints, and no second time once the invoice is paid', async () => {
    const doc = await received();
    await scan();
    expect(store.get('documents', doc.id).payments).toEqual([expect.objectContaining({ method: 'CASH', amount: '400.00', ekasaReceiptId: ID })]);
    await store.update('documents', doc.id, { payments: [paid], status: 'PAID' });
    expect((await scan()).doc.kind).toBe('EXPENSE_RECEIPT');
    expect(store.get('documents', doc.id).payments).toEqual([paid]);
  });

  it('is not taken for an invoice whose number equals the serial number of the receipt', async () => {
    const doc = await received({ number: '452', vs: '452' });
    const text = TEXT.replace(/Číslo faktúry.*/, 'Číslo dokladu: 452');
    let asked = 0;
    const out = await intakeFile(file(), { store, today, readFile: reader(text), transport: gateway({ ...ANSWER, seller: SELLER }), now: () => T0, offerReceiptPayment: async () => { asked += 1; return true; } });
    expect(asked).toBe(0);
    expect(out.doc.inbox.invoiceNumber).toBeUndefined();
    expect(store.get('documents', doc.id).payments).toEqual([]);
  });

  it.each(['Číslo dokladu: 452', 'Doklad č.: 452'])('is not offered for an invoice with its serial number while eKasa is down: %s', async (line) => {
    await received({ number: 'DF2026452', vs: '452', totals: { net: '1000.00', vat: '0.00', gross: '1000.00', payable: '1000.00' } });
    await received({ number: '452', vs: '900', totals: { net: '1000.00', vat: '0.00', gross: '1000.00', payable: '1000.00' } });
    const text = TEXT.replace(/Číslo faktúry.*/, line);
    const offline = `${OKP.toUpperCase()}:99920556677020001:270201153931:452:400.00`;
    let asked = 0;
    for (const qr of [[], [offline]]) {
      await intakeFile(file(), { store, today, readFile: async () => ({ kind: 'PDF', found: { xml: [], qr, text, ocrText: '' }, pages: [[]], canvases: [] }), transport: gateway(null), now: () => T0, offerReceiptPayment: async () => { asked += 1; return true; } });
      for (const d of expenses()) await store.remove('documents', d.id);
    }
    expect(asked).toBe(0);
  });
});

describe('own receipt known only from the later answer of eKasa', () => {
  const later = () => new Date(T0.getTime() + 2 * 60 * 1000);
  const wait = async (over = {}) => (await intakeFile(file(), { store, today, readFile: async () => ({ kind: 'IMAGE', found: { xml: [], qr: [ID], text: '', ocrText: '' }, pages: [[]], canvases: [] }), transport: gateway(null), now: () => T0, ...over })).doc;
  const retry = () => { const posted = []; return retryLookups({ store, transport: gateway(ANSWER), now: later, post: async (_s, d) => posted.push(d.id) }).then(results => ({ results, posted })); };

  it('moves onto the payment with its file and leaves the Inbox', async () => {
    const doc = await invoice({ status: 'PAID', payments: [paid] });
    const draft = await wait();
    const { results, posted } = await retry();
    expect(results).toEqual([expect.objectContaining({ id: draft.id, own: true, paid: doc.id })]);
    expect(posted).toEqual([]);
    const saved = store.get('documents', doc.id);
    expect(saved.payments[0]).toMatchObject({ ekasaReceiptId: ID, ekasaOkp: OKP });
    expect(saved.attachments.map(a => a.id)).toEqual(draft.attachments.map(a => a.id));
    expect(expenses()).toEqual([]);
  });

  it('stays with the reason and is not posted when no payment fits or the user changed it', async () => {
    const draft = await wait();
    expect((await retry()).posted).toEqual([]);
    const kept = store.get('documents', draft.id);
    expect(kept).toMatchObject({ status: 'TO_PROCESS', inbox: { ekasaLookup: { state: 'DONE', lastError: null } } });
    expect(kept.inbox.warnings).toEqual(['OWN_EKASA_RECEIPT']);
  });

  it.each([['changed', { category: 'office' }], ['paid', { payments: [{ ...paid, id: 'p2' }] }], ['noted', { note: 'pozri' }]])('keeps a draft the user %s', async (_, patch) => {
    const doc = await invoice({ status: 'PAID', payments: [paid] });
    const draft = await wait();
    await store.update('documents', draft.id, patch);
    expect((await retry()).results[0]).toMatchObject({ own: true, paid: null });
    expect(store.get('documents', draft.id).status).toBe('TO_PROCESS');
    expect(store.get('documents', doc.id).payments[0].ekasaReceiptId).toBeUndefined();
  });

  // Versions before 0.1.30 kept the answer of an edited draft aside also when the receipt was the company's own.
  const keptAside = async () => {
    const draft = await wait();
    return store.update('documents', draft.id, { number: 'typed', inbox: { ...draft.inbox, ekasaFound: ANSWER, ekasaLookup: { ...draft.inbox.ekasaLookup, state: 'DONE', nextAt: null } } });
  };
  const marked = (id) => {
    const kept = store.get('documents', id);
    expect(kept).toMatchObject({ status: 'TO_PROCESS', number: 'typed', inbox: { ownReceipt: true, warnings: ['OWN_EKASA_RECEIPT'] } });
    expect(kept.inbox.ekasaFound).toBeUndefined();
    return kept;
  };

  it('is marked, not rebuilt into an expense, when the user applies an answer kept aside', async () => {
    const draft = await keptAside();
    expect(await applyEkasaAnswer(store, draft, ANSWER, { force: true })).toMatchObject({ applied: false });
    await expect(saveDocument(store, marked(draft.id), valuesOf(draft), { today })).rejects.toMatchObject({ code: 'OWN_EKASA_RECEIPT' });
  });

  it('is marked by the next run of the queue, and the answer about a supplier stays aside', async () => {
    const draft = await keptAside();
    const shop = await store.insert('documents', { ...draft, id: undefined, inbox: { ...draft.inbox, ekasaFound: { ...ANSWER, seller: { name: 'Obchod', ico: '35000001' } } } });
    expect((await retry()).results).toEqual([]);
    marked(draft.id);
    expect(store.get('documents', shop.id).inbox).toMatchObject({ ekasaFound: { seller: { ico: '35000001' } } });
    expect(store.get('documents', shop.id).inbox.ownReceipt).toBeUndefined();
  });
});
