// Every way of taking a payment off a document gives the same status: the
// card of the document, cancelling its payment voucher in the cash book,
// removing it on the payments screen and undoing the bank match. A
// document that was sent (a send logged, or "sent" set by hand and kept in
// the change log) is sent again once nothing is paid, not issued.
import { describe, it, expect } from 'vitest';
import { auditEntryFor } from '@we-invoice/core';
import { newDraft } from '../../editor/draft.js';
import { issueDraft, addPayment, removePayment, setStatus } from '../../editor/actions.js';
import { cancelVoucher } from '../cash/operations.js';
import { removeManualPayment } from './actions-dialog.js';
import { confirmProposal, undoMatch } from '../bank/match-dialog.js';
import { CONTACT, memoryStore } from '../../documents/fixtures.js';

const TODAY = '2026-10-18';

async function invoice(store, contact) {
  const draft = newDraft({ kind: 'INVOICE', company: store.company(), contact, today: TODAY });
  return issueDraft(store, { ...draft, lines: [{ ...draft.lines[0], name: 'Consulting', qty: '1', unitPrice: '100' }] }, { emit: () => {} });
}

// Two sent invoices: one sent by e-mail, one marked sent by hand.
async function sentInvoices(store, contact) {
  const mailed = await invoice(store, contact);
  await store.update('documents', mailed.id, { status: 'SENT', sendLog: [{ at: '2026-10-18T10:00:00.000Z', channel: 'EMAIL', to: 'a@b.sk', result: 'SENT', detail: null }] });
  const marked = await invoice(store, contact);
  const after = await setStatus(store, marked.id, 'SENT');
  await store.insert('auditLog', auditEntryFor({ collection: 'documents', before: marked, after, at: '2026-10-18T10:00:00.000Z' }));
  return [mailed, marked];
}

const REMOVALS = {
  card: async (store, doc, payment) => removePayment(store, doc.id, payment.id),
  cashBook: async (store, doc, payment) => cancelVoucher(store, payment.voucher.id),
  paymentsScreen: async (store, doc, payment) => removeManualPayment(store, doc.id, payment.id)
};

describe('the status after a payment is removed', () => {
  Object.entries(REMOVALS).forEach(([way, remove]) => {
    it(`is sent again for a sent invoice (${way})`, async () => {
      const { store } = await memoryStore();
      const contact = await store.insert('contacts', structuredClone(CONTACT));
      for (const doc of await sentInvoices(store, contact)) {
        const payment = await addPayment(store, doc.id, { date: TODAY, amount: doc.totals.payable, method: 'CASH' });
        expect(store.get('documents', doc.id).status).toBe('PAID');
        await remove(store, doc, payment);
        expect(store.get('documents', doc.id).payments).toEqual([]);
        expect(store.get('documents', doc.id).status).toBe('SENT');
      }
      const plain = await invoice(store, contact);
      const payment = await addPayment(store, plain.id, { date: TODAY, amount: plain.totals.payable, method: 'CASH' });
      await remove(store, plain, payment);
      expect(store.get('documents', plain.id).status).toBe('ISSUED');
    });
  });

  it('is sent again for a sent invoice when its bank match is undone', async () => {
    const { store } = await memoryStore();
    const contact = await store.insert('contacts', structuredClone(CONTACT));
    for (const doc of await sentInvoices(store, contact)) {
      const tx = await store.insert('bankTransactions', { accountId: 'bank-1', date: TODAY, amount: doc.totals.payable, currency: 'EUR', vs: doc.vs || null, matched: null });
      await confirmProposal(store, tx.id, { allocations: [{ docId: doc.id, amount: doc.totals.payable }], confidence: 100 });
      expect(store.get('documents', doc.id).status).toBe('PAID');
      await undoMatch(store, tx.id);
      expect(store.get('documents', doc.id).payments).toEqual([]);
      expect(store.get('documents', doc.id).status).toBe('SENT');
    }
  });
});
