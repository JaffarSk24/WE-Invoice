// Writes of the cash desk: a new cash book gets its two numbering series
// (receipts and expenses) in the company settings; a voucher takes the next
// number of its series and moves the counter; cancelling a voucher that
// paid a document takes that payment off the document too, with the status
// removing it on the card gives (core statusAfterPayments). The texts of a
// saved voucher (purpose, the party and its contact) may be corrected,
// and the change log keeps the old and new name and identifiers;
// what moves money (amount, date, kind, book, number, VAT) never changes
// here: that is a cancellation and a new voucher. A voucher with VAT is
// part of the VAT records, so its texts stay as they are while its period
// is closed, like any other document there.
import { defaultCashSeries, buildCashVoucher, removePayments, isTaxCashVoucher, CASH_KINDS, CoreError } from '@we-invoice/core';
import { assertPeriodOpen } from '../../documents/period-guard.js';

function seriesList(store) {
  return (store.company()?.series || []).slice();
}

export async function createCashBook(store, { name, currency = 'EUR', openingBalance = '0', allowNegative = false }) {
  const index = store.list('cashBooks').length;
  const seriesIn = defaultCashSeries('CASH_IN', index);
  const seriesOut = defaultCashSeries('CASH_OUT', index);
  await store.updateCompany({ series: [...seriesList(store), seriesIn, seriesOut] });
  return store.insert('cashBooks', { name, currency, openingBalance, allowNegative, seriesInId: seriesIn.id, seriesOutId: seriesOut.id, kind: 'CASH' });
}

// The series of a book for a voucher kind; a book without one gets it now.
async function bookSeries(store, book, kind) {
  const field = kind === 'CASH_IN' ? 'seriesInId' : 'seriesOutId';
  const found = seriesList(store).find(s => s.id === book[field]);
  if (found) return found;
  const created = defaultCashSeries(kind, store.list('cashBooks').findIndex(b => b.id === book.id));
  await store.updateCompany({ series: [...seriesList(store), created] });
  await store.update('cashBooks', book.id, { [field]: created.id });
  return created;
}

/**
 * Stores a voucher. @param {{bookId: string, kind: string, date: string, amount: string, purpose: string,
 *   partner?: object|null, contactId?: string|null, vatRate?: string|null, paysDocId?: string|null, paymentId?: string|null}} input
 */
export async function createVoucher(store, input) {
  const book = store.get('cashBooks', input.bookId);
  const series = await bookSeries(store, book, input.kind);
  const taken = store.list('documents', { includeDeleted: true }).filter(d => d.seriesId === series.id).map(d => d.number);
  const { voucher, series: next } = buildCashVoucher({ ...input, book, series, taken });
  const saved = await store.insert('documents', voucher);
  await store.updateCompany({ series: seriesList(store).map(s => (s.id === next.id ? next : s)) });
  return saved;
}

export async function cancelVoucher(store, voucherId) {
  const voucher = store.get('documents', voucherId);
  await store.update('documents', voucherId, { status: 'CANCELLED' });
  if (voucher.paysDocId && voucher.paymentId) {
    const doc = store.get('documents', voucher.paysDocId);
    if (doc) await store.update('documents', doc.id, removePayments(doc, p => p.id === voucher.paymentId, store.list('auditLog')));
  }
}

export const VOUCHER_TEXT_FIELDS = Object.freeze(['purpose', 'partnerName', 'contactId']);
const PURPOSE_MAX = 500;
const vatId = (value) => (value ? String(value).replace(/\s+/g, '').toUpperCase() : null);

/**
 * Why the texts of a voucher cannot be edited (an error code), or null.
 * A cancelled voucher stays as it was; the voucher of a document payment
 * takes its text from the payment.
 */
export function voucherEditBlock(voucher) {
  if (!voucher || voucher.deleted || !CASH_KINDS.includes(voucher.kind)) return 'CASH_VOUCHER_NOT_FOUND';
  if (voucher.status === 'CANCELLED') return 'CASH_VOUCHER_CANCELLED';
  if (voucher.paysDocId || voucher.paymentId) return 'CASH_VOUCHER_PAYMENT';
  return null;
}

// The party after the edit: a newly linked contact gives its name and ids,
// dropping the link keeps the ids the voucher has, a name only renames.
function editedParty(old, voucher, changes, contact) {
  let party = old ? { ...old } : null;
  if ('contactId' in changes && (changes.contactId || null) !== (voucher.contactId || null)) {
    party = contact
      ? { ...(party || {}), contactId: contact.id, name: contact.name || '', ico: contact.ico || null, dic: contact.dic || null, icDph: vatId(contact.icDph), address: contact.address || undefined }
      : (party ? { ...party, contactId: null } : null);
  }
  if ('partnerName' in changes) {
    const name = String(changes.partnerName || '').trim();
    party = party ? { ...party, name } : (name ? { name, contactId: null, icDph: null, ico: null, dic: null } : null);
  }
  return party && (party.name || party.icDph || party.ico) ? party : null;
}

const PARTY_IDS = Object.freeze([['ico', 'partnerIco'], ['dic', 'partnerDic'], ['icDph', 'partnerIcDph']]);

// The change log lines of a new party: the name and the identifiers with
// their old and new values, the address named only (the log keeps no
// addresses, packages/core/reports/audit.js).
function partyChanges(old, party) {
  const lines = [];
  if ((party?.name || null) !== (old?.name || null)) lines.push({ field: 'partner', from: old?.name || null, to: party?.name || null });
  PARTY_IDS.forEach(([key, field]) => {
    const from = old?.[key] || null;
    const to = party?.[key] || null;
    if (from !== to) lines.push({ field, from, to });
  });
  if (JSON.stringify(old?.address || null) !== JSON.stringify(party?.address || null)) lines.push({ field: 'partnerAddress' });
  return lines;
}

/**
 * The patch of a text edit and the change log lines with the old and new
 * values. Any field outside VOUCHER_TEXT_FIELDS is refused, and so is a
 * new party with another IČ DPH on a voucher with VAT: the VAT records
 * read it. @returns {{patch: object|null, changes: Array<{field: string, from: string|null, to: string|null}>}}
 */
export function voucherTextPatch(voucher, changes, contact = null) {
  const block = voucherEditBlock(voucher);
  if (block) throw new CoreError(block, `voucher ${voucher?.number || voucher?.id || ''} cannot be edited`);
  const locked = Object.keys(changes || {}).filter(k => !VOUCHER_TEXT_FIELDS.includes(k));
  if (locked.length) throw new CoreError('CASH_VOUCHER_FIELD_LOCKED', `only the texts of a voucher change, not ${locked.join(', ')}`, { fields: locked });
  const patch = {};
  const logged = [];
  const line = voucher.lines?.[0] || {};
  if ('purpose' in changes) {
    const purpose = String(changes.purpose || '').trim().slice(0, PURPOSE_MAX);
    if (!purpose) throw new CoreError('CASH_VOUCHER_PURPOSE_MISSING', 'a voucher needs a purpose');
    if (purpose !== (line.name || '')) {
      patch.lines = [{ ...line, name: purpose }, ...(voucher.lines || []).slice(1)];
      logged.push({ field: 'purpose', from: line.name || null, to: purpose });
    }
  }
  const side = voucher.kind === 'CASH_IN' ? 'buyer' : 'seller';
  const old = voucher[side] || null;
  const party = editedParty(old, voucher, changes, contact);
  if (JSON.stringify(party) !== JSON.stringify(old)) {
    const withVat = line.vatCategory && line.vatCategory !== 'O';
    if (withVat && vatId(party?.icDph) !== vatId(old?.icDph)) {
      throw new CoreError('CASH_VOUCHER_VAT_PARTNER', 'the VAT ID of a voucher with VAT does not change');
    }
    patch[side] = party;
    logged.push(...partyChanges(old, party));
  }
  // A contact that is not there (deleted meanwhile) unlinks instead.
  if ('contactId' in changes && (changes.contactId || null) !== (voucher.contactId || null)) patch.contactId = contact ? contact.id : null;
  return { patch: Object.keys(patch).length ? patch : null, changes: logged };
}

/**
 * Stores corrected texts of a voucher and writes the change log entry
 * with the old and new values, like other edits that keep their values.
 * A voucher with VAT in a closed VAT period is refused (TAX_PERIOD_CLOSED).
 * @param {{purpose?: string, partnerName?: string, contactId?: string|null}} changes
 */
export async function editVoucherText(store, voucherId, changes) {
  const voucher = store.get('documents', voucherId);
  const contact = changes && changes.contactId ? store.get('contacts', changes.contactId) : null;
  const { patch, changes: logged } = voucherTextPatch(voucher, changes, contact);
  if (!patch) return voucher;
  if (isTaxCashVoucher(voucher)) assertPeriodOpen(voucher, { ...voucher, ...patch }, store.company());
  const saved = await store.update('documents', voucherId, patch);
  if (logged.length) {
    try {
      await store.insert('auditLog', { at: new Date().toISOString(), actor: null, device: null, action: 'UPDATE', entity: 'Document', entityId: voucherId, changes: logged, reason: 'cash voucher text edited' });
    } catch (e) {
      console.error(`Change log entry for voucher ${voucherId} could not be written`, e);
    }
  }
  return saved;
}
