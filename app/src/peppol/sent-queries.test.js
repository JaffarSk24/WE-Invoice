// How often the provider is asked when a record names no number and its XML
// is gone: only for the invoices it can belong to, once each, and nothing lost.
import { describe, it, expect } from 'vitest';
import { createSentSync } from './sent-sync.js';
import { invoice, record, setup } from '../../../tests/fixtures/peppol/sent-sync.js';
import { mockResponse } from './mock-provider.js';

const xmlReads = (env) => env.server.state.requests.filter(r => /^document\/sent\/[^/]+\/xml$/.test(r.path));
const numberAsked = (env) => env.sentAsked().filter(r => r.path.includes('invoiceNumber='));

describe('how often the provider is asked', () => {
  const wiped = (fields = {}) => record({ wiped: true, invoiceNumber: 'elsewhere', sentAt: '2026-12-10T10:05:00Z', statusDateTime: '2026-12-10T10:05:20Z', ...fields });
  const other = { name: 'Beta Obchod a.s.', dic: '2020000015', address: { country: 'SK' } };
  const run = async (env, clock) => { env.setClock(clock); return env.service.syncSent(); };
  const numbers = (env) => numberAsked(env).map(r => new URLSearchParams(r.path.split('?')[1]).get('invoiceNumber'));

  it('asks only for the invoices of the receiver of a record without a number and of the days around it, and each once', async () => {
    const env = await setup({ named: false, records: [wiped()] });
    for (let i = 0; i < 5; i++) await env.store.insert('documents', invoice({ number: `B${i}`, buyer: other, issueDate: '2026-10-05' }));
    await env.store.insert('documents', invoice());
    for (const at of ['2026-12-17T12:00:00.000Z', '2026-12-17T12:15:00.000Z', '2026-12-17T19:00:00.000Z', '2026-12-18T12:00:00.000Z']) await run(env, at);
    expect(numbers(env)).toEqual(['2026170']);
  });

  it('asks again when a new record without a number appears', async () => {
    const env = await setup({ named: false, records: [wiped()] });
    const doc = await env.store.insert('documents', invoice());
    await run(env, '2026-12-17T12:00:00.000Z');
    env.server.state.records.push(wiped({ documentId: 'vt-9', invoiceNumber: '2026170', sentAt: '2026-12-17T12:05:00Z', statusDateTime: '2026-12-17T12:05:20Z' }));
    await run(env, '2026-12-17T12:15:00.000Z');
    expect(numbers(env)).toEqual(['2026170', '2026170']);
    expect(env.store.get('documents', doc.id).peppol).toMatchObject({ status: 'DELIVERED', providerMessageId: 'vt-9' });
  });

  it('asks about a record of the last two days again after six hours: the provider may still have been filing it', async () => {
    const env = await setup({ named: false, records: [wiped({ sentAt: '2026-12-17T11:00:00Z', statusDateTime: '2026-12-17T11:00:20Z' })] });
    const doc = await env.store.insert('documents', invoice());
    await run(env, '2026-12-17T12:00:00.000Z');
    env.server.state.records[0].invoiceNumber = '2026170';
    await run(env, '2026-12-17T14:00:00.000Z');
    expect(numbers(env)).toHaveLength(1);
    await run(env, '2026-12-17T18:30:00.000Z');
    expect(numbers(env)).toHaveLength(2);
    expect(env.store.get('documents', doc.id).peppol.status).toBe('DELIVERED');
  });

  it('asks again when the question itself failed', async () => {
    const env = await setup({ named: false, records: [wiped({ invoiceNumber: '2026170' })] });
    const doc = await env.store.insert('documents', invoice());
    const handle = env.server.handle;
    env.server.handle = (req) => (req.path.includes('invoiceNumber=') ? mockResponse(503, { error: { code: 'X' } }) : handle(req));
    await run(env, '2026-12-17T12:00:00.000Z');
    expect(env.store.get('documents', doc.id).peppol?.status).toBeUndefined();
    env.server.handle = handle;
    await run(env, '2026-12-17T18:15:00.000Z');
    expect(env.store.get('documents', doc.id).peppol.status).toBe('DELIVERED');
  });

  it('reads a long list of records in portions, the newest first, without asking for the rest number by number', async () => {
    const records = Array.from({ length: 230 }, (_, i) => record({ documentId: `r${i}`, invoiceNumber: `P${i}`, sentAt: new Date(Date.UTC(2026, 11, 1, 0, i)).toISOString(), statusDateTime: new Date(Date.UTC(2026, 11, 1, 0, i)).toISOString() }));
    const env = await setup({ named: false, records });
    for (let i = 0; i < 230; i++) await env.store.insert('documents', invoice({ number: `P${i}`, issueDate: '2026-12-01' }));
    expect((await run(env, '2026-12-17T12:00:00.000Z')).linked).toBe(100);
    expect(env.store.list('documents').find(d => d.number === 'P229').peppol.status).toBe('DELIVERED');
    expect((await run(env, '2026-12-17T12:16:00.000Z')).linked).toBe(100);
    expect((await run(env, '2026-12-17T12:32:00.000Z')).linked).toBe(30);
    expect(xmlReads(env)).toHaveLength(230);
    expect(numberAsked(env)).toHaveLength(0);
  });

  it('goes on with the other invoices when the provider refuses one number, and does not ask it again', async () => {
    for (const status of [400, 503]) {
      const env = await setup({ named: false, records: [wiped({ invoiceNumber: '2026170' }), record({ documentId: 'vt-2', invoiceNumber: '2026169', sentAt: '2026-12-09T10:00:00Z' })] });
      await env.store.insert('documents', invoice({ number: '2026/171' }));
      const doc = await env.store.insert('documents', invoice({ issueDate: '2026-12-09', taxDate: '2026-12-09' }));
      const read = await env.store.insert('documents', invoice({ number: '2026169', issueDate: '2026-12-08', taxDate: '2026-12-08' }));
      const handle = env.server.handle;
      env.server.handle = (req) => {
        const answer = handle(req);
        return req.path.includes('2026%2F171') ? mockResponse(status, { error: { code: 'X' } }) : answer;
      };
      await run(env, '2026-12-17T12:00:00.000Z');
      expect(env.store.get('documents', read.id).peppol.status).toBe('DELIVERED');
      await run(env, '2026-12-17T12:16:00.000Z');
      expect(env.store.get('documents', doc.id).peppol.status).toBe('DELIVERED');
      expect(numbers(env).filter(n => n === '2026/171')).toHaveLength(1);
    }
  });

  it('takes an answer that is none (404) for no answer, not for a no', async () => {
    const env = await setup({ named: false, records: [wiped({ invoiceNumber: '2026170' })] });
    const doc = await env.store.insert('documents', invoice());
    const handle = env.server.handle;
    env.server.handle = (req) => (req.path.includes('invoiceNumber=') ? mockResponse(404, { error: { code: 'NOT_FOUND' } }) : handle(req));
    await run(env, '2026-12-17T12:00:00.000Z');
    env.server.handle = handle;
    await run(env, '2026-12-17T18:15:00.000Z');
    expect(env.store.get('documents', doc.id).peppol.status).toBe('DELIVERED');
  });

  it('asks the invoice of the day of the record first, so a short run of the app finds it too', async () => {
    const env = await setup({ named: false, records: [wiped({ invoiceNumber: 'N50', sentAt: '2026-08-20T10:00:00Z', statusDateTime: '2026-08-20T10:00:20Z' })] });
    for (let i = 0; i < 100; i++) await env.store.insert('documents', invoice({ number: `N${i}`, issueDate: new Date(Date.UTC(2026, 6, 1 + i)).toISOString().slice(0, 10) }));
    expect((await run(env, '2026-12-17T12:00:00.000Z')).linked).toBe(1);
    expect(numbers(env).length).toBeLessThan(5);
  });

  it('still warns of a record without a number that went to someone else', async () => {
    const env = await setup({ named: false, records: [wiped({ invoiceNumber: '2026170', receiverParticipantId: '0245:2020000015' })] });
    await env.store.insert('documents', invoice());
    expect((await run(env, '2026-12-17T12:00:00.000Z')).conflicts).toEqual(['2026170']);
  });

  it('keeps the warning in later runs and links the invoice once the buyer is corrected, also when the answer names no number', async () => {
    const env = await setup({ named: false, records: [wiped({ invoiceNumber: '2026170', receiverParticipantId: '0245:2020000015' }), record({ documentId: 'vt-2', invoiceNumber: '2026150' })] });
    const doc = await env.store.insert('documents', invoice());
    const handle = env.server.handle;
    env.server.handle = (req) => {
      const answer = handle(req);
      if (!req.path.includes('invoiceNumber=')) return answer;
      const rows = env.server.state.records.filter(r => req.path.includes(`invoiceNumber=${r.invoiceNumber}`)).map(({ invoiceNumber, ...rest }) => rest);
      return mockResponse(200, { documents: rows, nextPageToken: null });
    };
    expect((await run(env, '2026-12-17T12:00:00.000Z')).conflicts).toEqual(['2026170']);
    expect((await run(env, '2026-12-17T12:16:00.000Z')).conflicts).toEqual(['2026170']);
    await env.store.update('documents', doc.id, { buyer: other });
    expect((await run(env, '2026-12-17T12:32:00.000Z')).linked).toBe(1);
    expect(numbers(env)).toEqual(['2026170']);
  });

  it('asks the invoices of the receiver before the neighbours in time', async () => {
    const env = await setup({ named: false, records: [wiped({ invoiceNumber: 'MINE', sentAt: '2026-11-20T10:00:00Z', statusDateTime: '2026-11-20T10:00:20Z' })] });
    for (let i = 0; i < 60; i++) await env.store.insert('documents', invoice({ number: `N${i}`, buyer: other, issueDate: '2026-11-19' }));
    await env.store.insert('documents', invoice({ number: 'MINE', issueDate: '2026-11-02' }));
    expect((await run(env, '2026-12-17T12:00:00.000Z')).linked).toBe(1);
    expect(numbers(env)).toEqual(['MINE']);
  });

  it('does not take the record of another buyer from a loose match of numbers', async () => {
    const env = await setup({ named: false, records: [wiped({ documentId: 'a', invoiceNumber: '2026/1' }), wiped({ documentId: 'b', invoiceNumber: '2026/10', receiverParticipantId: '0245:2020000015' }), record({ documentId: 'c', invoiceNumber: '2026150' })] });
    const one = await env.store.insert('documents', invoice({ number: '2026/1' }));
    const ten = await env.store.insert('documents', invoice({ number: '2026/10', buyer: other }));
    const handle = env.server.handle;
    env.server.handle = (req) => {
      const answer = handle(req);
      const asked = new URLSearchParams(req.path.split('?')[1]).get('invoiceNumber');
      if (!asked) return answer;
      return mockResponse(200, { documents: env.server.state.records.filter(r => r.invoiceNumber.startsWith(asked)).map(({ invoiceNumber, ...rest }) => rest), nextPageToken: null });
    };
    await run(env, '2026-12-17T12:00:00.000Z');
    await run(env, '2026-12-17T12:16:00.000Z');
    expect(env.store.get('documents', one.id).peppol).toMatchObject({ status: 'DELIVERED', providerMessageId: 'a' });
    expect(env.store.get('documents', ten.id).peppol).toMatchObject({ status: 'DELIVERED', providerMessageId: 'b' });
  });

  it('asks a refused number again after a day, not sooner', async () => {
    const env = await setup({ named: false, records: [wiped({ invoiceNumber: '2026170' })] });
    const doc = await env.store.insert('documents', invoice());
    const handle = env.server.handle;
    env.server.handle = (req) => { const answer = handle(req); return req.path.includes('invoiceNumber=') ? mockResponse(400, { error: { code: 'X' } }) : answer; };
    await run(env, '2026-12-17T12:00:00.000Z');
    env.server.handle = handle;
    await run(env, '2026-12-17T20:00:00.000Z');
    expect(numbers(env)).toHaveLength(1);
    await run(env, '2026-12-18T12:01:00.000Z');
    expect(env.store.get('documents', doc.id).peppol.status).toBe('DELIVERED');
  });

  it('does not learn numbers from an answer that is the whole list again', async () => {
    const rows = ['A', 'B'].map((n, i) => ({ id: `v${n}`, status: 'delivered', receiverId: '0245:2020000004', at: `2026-12-0${i + 1}T10:00:00Z`, sentAt: `2026-12-0${i + 1}T10:00:00Z` }));
    const docs = ['A', 'B'].map((n, i) => invoice({ id: n, number: n, issueDate: `2026-12-0${i + 1}` }));
    const learned = new Map();
    const store = { readOnly: false, company: () => ({ id: 'c1' }), list: (c) => (c === 'documents' ? docs : []), get: (_, id) => docs.find(d => d.id === id), update: async () => {} };
    const adapter = { sent: async () => ({ items: rows.map(r => ({ ...r })), next: 'more' }) };
    const listed = { sent: async (q) => (q.invoiceNumber ? adapter.sent() : { items: rows.map(r => ({ ...r })), next: null }) };
    await createSentSync({ store, connect: async () => ({ adapter: listed, provider: { id: 'verteco' } }), numbers: learned, now: () => '2026-12-17T12:00:00.000Z' }).run();
    expect(learned.size).toBe(0);
  });
});
