// @vitest-environment happy-dom
// Bank statements as files and the cash they move: stored lines shown
// readable, cash withdrawals booked with the cash book (the cash book
// label in the party column drawn apart from real names), several
// statements at once.
import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { createStore, memoryAdapter } from '../../store/index.js';
import { resetPrefsCache } from '../../prefs.js';
import { matchBankTx, withImportKeys } from '@we-invoice/core';
import { readBatch, storeBatch } from './bank/import-batch.js';
import { bookCashTransfer, undoCashTransfer } from './bank/cash-transfer.js';
import { openImportDialog } from './bank/import-dialog.js';
import { renderBank } from './bank/view.js';
import { t } from '../../i18n/index.js';
import { moneyState, shownTransactions } from './shared/data.js';

const ACCOUNT = { id: 'acc', name: 'Tatra', iban: 'SK3911000000002900123456', bic: 'TATRSKBX', currency: 'EUR', isDefault: true };
const invoice = (fields = {}) => ({
  kind: 'INVOICE', status: 'ISSUED', number: 'FA20260001', vs: '20260001', currency: 'EUR', issueDate: '2026-09-20', dueDate: '2026-10-04',
  buyer: { name: 'Alfa s.r.o.' }, lines: [], payments: [], totals: { net: '100.00', vat: '0.00', gross: '100.00', payable: '100.00' }, ...fields
});

async function freshStore() {
  const store = createStore({ adapter: memoryAdapter(), emitter: () => {} });
  await store.open();
  await store.createCompany({ name: 'Vzorova firma', bankAccounts: [ACCOUNT], series: [], vatMode: 'NONPAYER' });
  return store;
}

const ctx = { transport: { files: {} }, t: (k) => k, showError: () => {} };

beforeEach(() => { document.body.innerHTML = ''; localStorage.clear(); resetPrefsCache(); });

describe('stored bank lines', () => {
  it('show the narrative of Tatra banka markup and leave out unmatched zero lines', () => {
    const list = shownTransactions([
      { id: 'a', amount: '-1.60', message: '<NtryInf Ctg="CA_252" Ini="P00" BkCh="TXA" Mthd="O"><Nrtv>Transakčná daň 05.10.2026</Nrtv></NtryInf>' },
      { id: 'b', amount: '0.00', message: 'Poplatok za balík', matched: null },
      { id: 'c', amount: '-36.90', message: 'Sluzby uctovnictva' }
    ]);
    expect(list.map(tx => [tx.id, tx.message])).toEqual([['a', 'Transakčná daň 05.10.2026'], ['c', 'Sluzby uctovnictva']]);
  });
});

describe('cash moved between bank and cash book', () => {
  it('books a withdrawal as a cash receipt outside VAT, and undoes it', async () => {
    const store = await freshStore();
    const [tx] = withImportKeys(ACCOUNT.id, [{ date: '2026-10-05', amount: '-200.00', currency: 'EUR', message: 'Výber z bankomatu, Bratislava', counterpartyName: 'TB Lamac', ref: 'atm1' }]);
    const saved = await store.insert('bankTransactions', { ...tx, matched: null });
    const [proposal] = matchBankTx(saved, store.list('documents'));
    expect(proposal).toMatchObject({ kind: 'CASH_TRANSFER', transfer: 'WITHDRAWAL' });
    const voucher = await bookCashTransfer(store, saved.id, proposal, { bookName: 'Hlavna', purpose: 'Výber hotovosti' });
    expect(voucher).toMatchObject({ kind: 'CASH_IN', bankTxId: saved.id, ekasaSale: false, totals: expect.objectContaining({ gross: '200.00' }) });
    expect(voucher.lines[0].vatCategory).toBe('O');
    expect(store.list('cashBooks')).toHaveLength(1);
    expect(store.get('bankTransactions', saved.id).matched).toMatchObject({ docId: voucher.id, confirmed: true });
    expect(moneyState().bankTransactions[0].counterpartyName).toBe('TB Lamac');
    await undoCashTransfer(store, saved.id);
    expect(store.get('documents', voucher.id).status).toBe('CANCELLED');
    expect(store.get('bankTransactions', saved.id).matched).toBe(null);
  });

  it('puts the transfer into the cash journal of a sole trader with simple bookkeeping', async () => {
    const store = await freshStore();
    await store.updateCompany({ taxpayerType: 'FO', accountingMode: 'SIMPLE' });
    const [tx] = withImportKeys(ACCOUNT.id, [{ date: '2026-10-06', amount: '500.00', currency: 'EUR', message: 'Vklad hotovosti cez bankomat', ref: 'dep1' }]);
    const saved = await store.insert('bankTransactions', { ...tx, matched: null });
    const voucher = await bookCashTransfer(store, saved.id, { transfer: 'DEPOSIT' }, { bookName: 'Hlavna', purpose: 'Vklad' });
    expect(voucher.kind).toBe('CASH_OUT');
    expect(store.list('ledgerEntries')).toEqual([expect.objectContaining({ direction: 'TRANSFER', medium: 'CASH', amount: '500.00', category: 'TRANSFER', docId: voucher.id })]);
    await undoCashTransfer(store, saved.id);
    expect(store.list('ledgerEntries')).toEqual([]);
  });

  it('shows the party of the matched document when the line names none', async () => {
    const store = await freshStore();
    const doc = await store.insert('documents', invoice({ kind: 'RECEIVED_INVOICE', status: 'PROCESSED', seller: { name: 'Seyfor Slovensko, a.s.' }, buyer: null }));
    const [tx] = withImportKeys(ACCOUNT.id, [{ date: '2026-09-03', amount: '-100.00', currency: 'EUR', message: 'POS nákup', ref: 'pos1' }]);
    const saved = await store.insert('bankTransactions', { ...tx, matched: { docId: doc.id, confidence: 100, confirmed: true } });
    expect(moneyState().bankTransactions.find(x => x.id === saved.id).counterpartyName).toBe('Seyfor Slovensko, a.s.');
  });

  it('draws the cash book label of a transfer apart from a real party', async () => {
    const store = await freshStore();
    const doc = await store.insert('documents', invoice({ kind: 'RECEIVED_INVOICE', status: 'PROCESSED', seller: { name: 'Seyfor Slovensko, a.s.' }, buyer: null }));
    const [paid, deposit] = withImportKeys(ACCOUNT.id, [
      { date: '2026-09-03', amount: '-100.00', currency: 'EUR', message: 'POS nákup', ref: 'pos1' },
      { date: '2026-10-06', amount: '500.00', currency: 'EUR', message: 'Vklad hotovosti cez bankomat', ref: 'dep1' }
    ]);
    await store.insert('bankTransactions', { ...paid, matched: { docId: doc.id, confidence: 100, confirmed: true } });
    const saved = await store.insert('bankTransactions', { ...deposit, matched: null });
    await bookCashTransfer(store, saved.id, { transfer: 'DEPOSIT' }, { bookName: 'Hlavna', purpose: 'Vklad' });
    const shown = moneyState().bankTransactions.find(x => x.id === saved.id);
    expect(shown).toMatchObject({ counterpartyName: t('bank.transfer.party'), counterpartyIsLabel: true });
    expect(store.get('bankTransactions', saved.id).counterpartyIsLabel).toBeUndefined();
    const root = document.createElement('main');
    document.body.append(root);
    renderBank(root, ctx);
    expect([...root.querySelectorAll('.bank-party-label')].map(el => el.textContent)).toEqual([t('bank.transfer.party')]);
    expect(root.textContent).toContain('Seyfor Slovensko, a.s.');
  });
});

describe('several statements at once', () => {
  // Tests run from the repository root.
  const fixture = (name) => readFileSync(`tests/fixtures/bank/${name}`);
  const file = (name, bytes) => ({ name, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) });

  it('reads every file, stores an overlapping movement once and leaves out what it cannot read', async () => {
    const store = await freshStore();
    const csv = fixture('csv/365bank.csv');
    const rows = await readBatch([file('a.csv', csv), file('copy.csv', csv), file('broken.csv', new TextEncoder().encode('nothing here'))],
      { accounts: [ACCOUNT], existing: [], accountId: ACCOUNT.id });
    expect(rows[0].fresh.length).toBeGreaterThan(0);
    expect(rows[1]).toMatchObject({ fresh: [], duplicates: expect.any(Array) });
    expect(rows[1].duplicates).toHaveLength(rows[0].fresh.length);
    expect(rows[2].problem).toBeTruthy();
    const ids = await storeBatch(store, rows);
    expect(ids).toHaveLength(rows[0].fresh.length);
    expect(new Set(store.list('bankTransactions').map(tx => tx.importId)).size).toBe(1);
  });

  it('removes the bank fee an older import read twice when the statement comes again', async () => {
    const store = await freshStore();
    const xml = `<?xml version="1.0" encoding="utf-8"?><Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02"><BkToCstmrStmt><Stmt><Id>S</Id>
<Acct><Id><IBAN>${ACCOUNT.iban}</IBAN></Id><Ccy>EUR</Ccy></Acct><Ntry><NtryRef>N1</NtryRef><Amt Ccy="EUR">7.00</Amt><CdtDbtInd>DBIT</CdtDbtInd><Sts>BOOK</Sts>
<BookgDt><Dt>2026-10-31</Dt></BookgDt><NtryDtls><TxDtls><Refs><AcctSvcrRef>VP1</AcctSvcrRef></Refs></TxDtls></NtryDtls>
<NtryDtls><Btch><TtlAmt Ccy="EUR">7.00</TtlAmt></Btch><TxDtls><Refs><AcctSvcrRef>548</AcctSvcrRef></Refs><AmtDtls><InstdAmt><Amt Ccy="EUR">7.00</Amt></InstdAmt></AmtDtls></TxDtls></NtryDtls>
<AddtlNtryInf>Poplatok</AddtlNtryInf></Ntry></Stmt></BkToCstmrStmt></Document>`;
    // What an older version stored: the fee once per detail, one of them matched by hand.
    const [kept, twin, matchedTwin] = withImportKeys(ACCOUNT.id, [
      { date: '2026-10-31', amount: '-7.00', currency: 'EUR', message: 'Poplatok', ref: 'VP1' },
      { date: '2026-10-31', amount: '-7.00', currency: 'EUR', message: 'Poplatok', ref: '548' },
      { date: '2026-10-31', amount: '-7.00', currency: 'EUR', message: 'Poplatok', ref: '548' }
    ]);
    for (const tx of [kept, twin]) await store.insert('bankTransactions', { ...tx, importId: 'old', matched: null });
    await store.insert('bankTransactions', { ...matchedTwin, importId: 'old', matched: { docId: 'd', confidence: 100, confirmed: true } });
    const rows = await readBatch([file('s.xml', new TextEncoder().encode(xml))], { accounts: [ACCOUNT], existing: store.list('bankTransactions'), accountId: ACCOUNT.id });
    expect(rows[0]).toMatchObject({ fresh: [], duplicates: [expect.objectContaining({ ref: 'VP1' })] });
    expect(rows[0].stale.map(tx => tx.id)).toEqual([store.list('bankTransactions').find(tx => tx.ref === '548' && !tx.matched).id]);
    await storeBatch(store, rows);
    // The twin a user matched by hand stays.
    expect(store.list('bankTransactions').map(tx => `${tx.ref} ${tx.matched ? 'matched' : 'open'}`).sort()).toEqual(['548 matched', 'VP1 open']);
  });

  it('opens a place to drop statements on', async () => {
    await freshStore();
    openImportDialog(ctx);
    expect(document.querySelector('.modal-content .file-drop input[type="file"]').multiple).toBe(true);
    expect(document.querySelector('.modal-content .file-drop h3').textContent).toBe(t('bank.import.drop.title'));
  });
});
