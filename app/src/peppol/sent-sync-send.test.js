// Right before sending, the provider is asked again: an invoice sent elsewhere
// meanwhile is never sent a second time.
import { describe, it, expect } from 'vitest';
import { sentToBuyer, createSentSync } from './sent-sync.js';
import { invoice, record, setup } from '../../../tests/fixtures/peppol/sent-sync.js';

describe('no second e-invoice', () => {
  it('asks the provider right before sending and sends nothing when the invoice was sent elsewhere meanwhile', async () => {
    const env = await setup();
    const doc = await env.store.insert('documents', invoice());
    env.server.state.records.push(record());
    const after = await env.service.send(doc.id);
    expect(env.server.state.sent).toHaveLength(0);
    expect(after.peppol).toMatchObject({ status: 'DELIVERED', external: true, providerMessageId: 'vt-1', revision: 0 });
  });

  it('sends when the provider has only a refused attempt of the number', async () => {
    const env = await setup({ records: [record({ status: 'rejected', deliveredAt: null })] });
    const doc = await env.store.insert('documents', invoice());
    const after = await env.service.send(doc.id);
    expect(env.server.state.sent).toHaveLength(1);
    expect(after.peppol).toMatchObject({ status: 'ACCEPTED', external: false, revision: 1 });
  });

  it('does not send when the provider cannot say whether the invoice was sent', async () => {
    const env = await setup();
    const doc = await env.store.insert('documents', invoice());
    env.server.state.fail = { status: 500, path: 'document/sent?limit=200&invoiceNumber=2026170', times: 99 };
    const after = await env.service.send(doc.id);
    expect(env.server.state.sent).toHaveLength(0);
    expect(after.peppol.status).toBe('FAILED');
  });

  it('still sends when the provider refuses the question itself', async () => {
    const env = await setup();
    const doc = await env.store.insert('documents', invoice());
    env.server.state.fail = { status: 400, path: 'document/sent?limit=200&invoiceNumber=2026170', times: 1 };
    const after = await env.service.send(doc.id);
    expect(env.server.state.sent).toHaveLength(1);
    expect(after.peppol.status).toBe('ACCEPTED');
  });

  it('gives no list to a plain SAPI-SK provider, so its sends never depend on one', async () => {
    const { createSapiSkAdapter } = await import('./adapters/sapi-sk.js');
    const { createVertecoAdapter } = await import('./adapters/verteco.js');
    const client = { provider: { id: 'x' }, request: async () => ({ body: {} }) };
    const options = { client, credentials: { clientId: 'a', clientSecret: 'b' }, participantId: '0245:1' };
    expect(createSapiSkAdapter(options).sent).toBeUndefined();
    expect(typeof createVertecoAdapter(options).sent).toBe('function');
  });

  it('says so, with no retry, when another e-invoice went out under the number of the app\'s own failed send', async () => {
    const env = await setup({ records: [record({ documentId: 'vt-other', status: 'sent', deliveredAt: null })] });
    const doc = await env.store.insert('documents', invoice({ peppol: { direction: 'OUT', status: 'FAILED', revision: 1, attempts: 1, providerMessageId: 'vt-mine', nextAttemptAt: '2026-12-17T11:00:00.000Z', errors: [] } }));
    const after = await env.service.send(doc.id);
    expect(env.server.state.sent).toHaveLength(0);
    expect(after.peppol).toMatchObject({ status: 'FAILED', nextAttemptAt: null, errors: [{ code: 'PEPPOL_SENT_ELSEWHERE', message: 'vt-other' }] });
    expect((await env.service.tick()).retried).toBe(0);
  });

  it('finishes like a send an earlier send of the app whose answer was lost', async () => {
    const env = await setup({ records: [record({ documentId: 'vt-mine', status: 'sent', deliveredAt: null })] });
    const doc = await env.store.insert('documents', invoice({ peppol: { direction: 'OUT', status: 'FAILED', revision: 1, attempts: 1, providerMessageId: null, errors: [] } }));
    const after = await env.service.send(doc.id);
    expect(env.server.state.sent).toHaveLength(0);
    expect(after.peppol).toMatchObject({ status: 'ACCEPTED', external: false, providerMessageId: 'vt-mine' });
    expect(after).toMatchObject({ status: 'SENT', lockedAt: '2026-12-10T10:05:00Z' });
    expect(after.sendLog).toHaveLength(1);
  });

  it('never gives one record to a second document at sending', async () => {
    const env = await setup({ records: [record()] });
    await env.store.insert('documents', invoice({ number: 'OTHER', peppol: { direction: 'OUT', status: 'DELIVERED', external: true, providerMessageId: 'vt-1', errors: [] } }));
    const doc = await env.store.insert('documents', invoice());
    const after = await env.service.send(doc.id);
    expect(env.server.state.sent).toHaveLength(0);
    expect(after.peppol.errors[0].code).toBe('PEPPOL_SENT_ELSEWHERE');
  });

  it('never retries from the app a transfer that failed outside it', async () => {
    const env = await setup({ records: [record({ status: 'failed', deliveredAt: null, statusReason: 'transport_failed', sentAt: '2026-12-17T11:00:00Z', statusDateTime: '2026-12-17T11:00:00Z' })] });
    const doc = await env.store.insert('documents', invoice());
    await env.service.syncSent();
    expect(env.store.get('documents', doc.id).peppol).toMatchObject({ status: 'FAILED', external: true });
    await env.service.send(doc.id);
    expect(env.server.state.sent).toHaveLength(0);
  });

  it('sends once the other program has given up on its failed transfer', async () => {
    const env = await setup({ records: [record({ status: 'failed', deliveredAt: null, statusReason: 'transport_failed' })] });
    const doc = await env.store.insert('documents', invoice());
    await env.service.syncSent();
    expect(env.store.get('documents', doc.id).peppol).toMatchObject({ status: 'FAILED', external: true });
    const after = await env.service.send(doc.id);
    expect(env.server.state.sent).toHaveLength(1);
    expect(after.peppol).toMatchObject({ status: 'ACCEPTED', external: false });
  });

  it('learns of a later delivered attempt after a refused one and never sends the invoice again', async () => {
    const env = await setup({ records: [record({ documentId: 'vt-x', status: 'rejected', deliveredAt: null, statusDateTime: '2026-12-10T10:00:00Z' })] });
    const doc = await env.store.insert('documents', invoice());
    await env.service.syncSent();
    expect(env.store.get('documents', doc.id).peppol).toMatchObject({ status: 'REJECTED', providerMessageId: 'vt-x' });
    env.server.state.records.push(record({ documentId: 'vt-y', statusDateTime: '2026-12-11T10:00:00Z' }));
    const after = await env.service.send(doc.id);
    expect(env.server.state.sent).toHaveLength(0);
    expect(after.peppol).toMatchObject({ status: 'DELIVERED', providerMessageId: 'vt-y', external: true });
  });

  it('keeps a send made while the list was being read', async () => {
    const env = await setup({ records: [record({ status: 'rejected', deliveredAt: null })] });
    const doc = await env.store.insert('documents', invoice());
    const own = { direction: 'OUT', status: 'ACCEPTED', revision: 1, external: false, providerId: 'verteco', providerMessageId: 'vt-2', xmlFileId: 'x', sentAt: '2026-12-17T11:59:00.000Z', errors: [] };
    const sync = createSentSync({
      store: env.store,
      now: () => '2026-12-17T12:00:00.000Z',
      connect: async () => ({
        provider: { id: 'verteco' },
        adapter: {
          async sent() {
            // The app's own send finishes while the provider answers.
            await env.store.update('documents', doc.id, { peppol: own });
            return { items: [{ id: 'vt-1', invoiceNumber: '2026170', receiverId: '0245:2020000004', status: 'rejected', at: '2026-12-10T10:00:00Z' }], next: null };
          }
        }
      })
    });
    await sync.run();
    expect(env.store.get('documents', doc.id).peppol).toEqual(own);
  });

  it('matches a receiver written with its identifier scheme', () => {
    expect(sentToBuyer(invoice(), { receiverId: 'iso6523-actorid-upis::0245:2020000004' })).toBe(true);
  });

  it('takes an empty list as the whole answer and asks no number one by one', async () => {
    const env = await setup();
    await env.store.insert('documents', invoice());
    expect(await env.service.syncSent()).toMatchObject({ linked: 0, missing: [] });
    expect(env.sentAsked().filter(r => r.path.includes('invoiceNumber'))).toHaveLength(0);
  });

  it('stops asking about an invoice taken over long ago and never confirmed', async () => {
    const env = await setup({ named: false });
    await env.store.insert('documents', invoice({ peppol: { direction: 'OUT', status: 'ACCEPTED', revision: 1, providerMessageId: 'vt-9', sentAt: '2026-10-01T10:00:00.000Z', errors: [] } }));
    await env.service.syncSent();
    expect(env.sentAsked().filter(r => r.path.includes('invoiceNumber'))).toHaveLength(0);
  });
});
