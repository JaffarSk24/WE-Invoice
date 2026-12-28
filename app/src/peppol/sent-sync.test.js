// The provider's list of sent documents: invoices sent outside the app (the
// provider's portal, another program) take their state, nothing is created and
// nothing is sent twice.
import { describe, it, expect } from 'vitest';
import { sentToBuyer, bestRecord, stateFromRecord } from './sent-sync.js';
import { invoice, record, setup } from '../../../tests/fixtures/peppol/sent-sync.js';

describe('the list of sent documents', () => {
  it('gives an invoice sent from another program its delivery, creates nothing and never sends it again', async () => {
    const env = await setup({ records: [record()] });
    const doc = await env.store.insert('documents', invoice());
    const result = await env.service.syncSent();
    expect(result).toMatchObject({ supported: true, linked: 1, updated: 0, conflicts: [], missing: [] });
    const after = env.store.get('documents', doc.id);
    expect(after.peppol).toMatchObject({
      direction: 'OUT', status: 'DELIVERED', external: true, providerId: 'verteco', providerMessageId: 'vt-1',
      sentAt: '2026-12-10T10:05:00Z', deliveredAt: '2026-12-10T10:05:20Z', revision: 0
    });
    // Not locked by the app: the other program stays its source.
    expect(after.lockedAt ?? null).toBeNull();
    expect(after.status).toBe('ISSUED');
    expect(env.store.list('documents')).toHaveLength(1);
    await env.service.send(doc.id);
    expect(env.server.state.sent).toHaveLength(0);
    // A second read changes nothing.
    env.setClock('2026-12-17T13:00:00.000Z');
    expect(await env.service.syncSent()).toMatchObject({ linked: 0, updated: 0 });
  });

  it('leaves a number alone when two documents carry it', async () => {
    const env = await setup({ records: [record()] });
    await env.store.insert('documents', invoice());
    await env.store.insert('documents', invoice());
    const result = await env.service.syncSent();
    expect(result).toMatchObject({ linked: 0, conflicts: ['2026170'] });
    expect(env.store.list('documents').every(d => !d.peppol)).toBe(true);
  });

  it('leaves a number alone when the record went to someone else', async () => {
    const env = await setup({ records: [record({ receiverParticipantId: '0245:2099999999' })] });
    const doc = await env.store.insert('documents', invoice());
    const result = await env.service.syncSent();
    expect(result).toMatchObject({ linked: 0, conflicts: ['2026170'] });
    expect(env.store.get('documents', doc.id).peppol ?? null).toBeNull();
  });

  it('names what the provider sent that the app does not have, without creating it', async () => {
    const env = await setup({ records: [record(), record({ documentId: 'vt-2', invoiceNumber: '2026171' })] });
    await env.store.insert('documents', invoice());
    const result = await env.service.syncSent();
    expect(result).toMatchObject({ linked: 1, missing: ['2026171'] });
    expect(env.store.list('documents')).toHaveLength(1);
  });

  it('asks number by number when neither the list nor the kept XML names the numbers, and not again soon after', async () => {
    const env = await setup({ records: [record({ wiped: true })], named: false });
    const doc = await env.store.insert('documents', invoice());
    await env.store.insert('documents', invoice({ number: '2026172' }));
    const result = await env.service.syncSent();
    expect(result).toMatchObject({ linked: 1, missing: [] });
    expect(env.store.get('documents', doc.id).peppol.status).toBe('DELIVERED');
    // Asked until the record has said whose it is; the other number has nothing left to be asked about.
    const asked = env.sentAsked().map(r => new URLSearchParams(r.path.split('?')[1]).get('invoiceNumber')).filter(Boolean);
    expect(asked).toContain('2026170');
    expect(asked.length).toBe(new Set(asked).size);
    env.setClock('2026-12-17T12:30:00.000Z');
    const before = env.sentAsked().length;
    await env.service.syncSent();
    // The list is read again, the unmatched number is not asked again within hours.
    expect(env.sentAsked().slice(before).filter(r => r.path.includes('invoiceNumber'))).toHaveLength(0);
  });

  it('tells an invoice sent from the app that it was delivered and keeps it the app\'s own', async () => {
    const env = await setup();
    const doc = await env.store.insert('documents', invoice());
    const sent = await env.service.send(doc.id);
    expect(sent.peppol).toMatchObject({ status: 'ACCEPTED', revision: 1, external: false });
    env.server.state.records.push(record({ documentId: sent.peppol.providerMessageId }));
    env.setClock('2026-12-17T13:00:00.000Z');
    const result = await env.service.syncSent();
    expect(result).toMatchObject({ linked: 0, updated: 1 });
    expect(env.store.get('documents', doc.id).peppol).toMatchObject({ status: 'DELIVERED', external: false, revision: 1, sentAt: '2026-12-17T12:00:00.000Z' });
  });

  it('shows a rejected record as a problem, and a send from the app then becomes the app\'s own', async () => {
    const env = await setup({ records: [record({ status: 'rejected', statusReason: 'validation_failed', deliveredAt: null })] });
    const doc = await env.store.insert('documents', invoice());
    await env.service.syncSent();
    expect(env.store.get('documents', doc.id).peppol).toMatchObject({ status: 'REJECTED', external: true, errors: [{ code: 'PEPPOL_REJECTED', message: 'validation_failed' }] });
    const sent = await env.service.send(doc.id);
    expect(sent.peppol).toMatchObject({ status: 'ACCEPTED', external: false, revision: 1 });
    expect(env.server.state.sent).toHaveLength(1);
  });

  it('does nothing with a provider that has no such list', async () => {
    const env = await setup({ sentList: false });
    const doc = await env.store.insert('documents', invoice());
    expect(await env.service.syncSent()).toMatchObject({ supported: false, linked: 0 });
    expect(env.store.get('documents', doc.id).peppol ?? null).toBeNull();
  });

  it('takes the provider document id Verteco answers on sending', async () => {
    const env = await setup();
    const handle = env.server.handle;
    env.server.handle = async (req) => {
      const res = await handle(req);
      if (req.path !== 'document/send') return res;
      const body = await res.json();
      return { ...res, json: async () => ({ providerDocumentId: `vt-${body.documentId}`, status: 'ACCEPTED' }), text: async () => JSON.stringify({ providerDocumentId: `vt-${body.documentId}`, status: 'ACCEPTED' }) };
    };
    const doc = await env.store.insert('documents', invoice());
    expect((await env.service.send(doc.id)).peppol.providerMessageId).toBe('vt-prov-1');
  });
});

describe('matching rules', () => {
  it('compares the receiver with any id of the buyer', () => {
    expect(sentToBuyer(invoice(), { receiverId: '0245:2020000004' })).toBe(true);
    expect(sentToBuyer(invoice(), { receiverId: '9950:SK2020000004' })).toBe(true);
    expect(sentToBuyer(invoice(), { receiverId: '0245:2099999999' })).toBe(false);
    expect(sentToBuyer(invoice(), { receiverId: null })).toBe(true);
  });

  it('follows the furthest state, then the latest record', () => {
    const rows = [
      { id: 'a', status: 'rejected', at: '2026-12-10T10:00:00Z' },
      { id: 'b', status: 'delivered', at: '2026-12-10T11:00:00Z' },
      { id: 'c', status: 'submitted', at: '2026-12-10T12:00:00Z' },
      { id: 'd', status: 'unknown', at: '2026-12-10T13:00:00Z' }
    ];
    expect(bestRecord(rows).id).toBe('b');
    expect(bestRecord(rows.filter(r => r.id !== 'b')).id).toBe('c');
    expect(bestRecord([{ id: 'x', status: 'unknown' }])).toBeNull();
  });

  it('keeps the app\'s own send on its own record', () => {
    const doc = invoice({ peppol: { direction: 'OUT', status: 'ACCEPTED', revision: 2, providerMessageId: 'vt-2', errors: [] } });
    expect(stateFromRecord(doc, { id: 'vt-1', status: 'rejected' }, 'verteco')).toBeNull();
    expect(stateFromRecord(doc, { id: 'vt-1', status: 'delivered' }, 'verteco')).toBeNull();
    expect(stateFromRecord(doc, { id: 'vt-2', status: 'delivered', at: '2026-12-10T10:05:20Z' }, 'verteco')).toMatchObject({ status: 'DELIVERED', external: false });
  });

  it('counts a record that is not delivered yet as taken over, and changes nothing when nothing is new', () => {
    const doc = invoice();
    const next = stateFromRecord(doc, { id: 'vt-1', status: 'undeliverable', sentAt: '2026-12-10T10:05:00Z', at: '2026-12-10T10:05:00Z' }, 'verteco');
    expect(next).toMatchObject({ status: 'ACCEPTED', external: true, deliveredAt: null });
    expect(stateFromRecord({ ...doc, peppol: next }, { id: 'vt-1', status: 'sent', sentAt: '2026-12-10T10:05:00Z' }, 'verteco')).toBeNull();
  });
});
