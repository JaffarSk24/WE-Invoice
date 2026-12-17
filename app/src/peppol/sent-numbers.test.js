// Verteco's list of sent documents carries no invoice numbers: each record
// learns its number from the XML the provider keeps, the newest first, so
// the invoices of these days show their state at the first read.
import { describe, it, expect } from 'vitest';
import { createSentSync } from './sent-sync.js';
import { ublNumber } from './adapters/sapi-sk.js';
import { invoice, record, setup } from '../../../tests/fixtures/peppol/sent-sync.js';
import { mockResponse } from './mock-provider.js';

const xmlReads = (env) => env.server.state.requests.filter(r => /^document\/sent\/[^/]+\/xml$/.test(r.path));
const numberAsked = (env) => env.sentAsked().filter(r => r.path.includes('invoiceNumber='));

describe('a list of sent documents without numbers', () => {
  it('reads each number from the kept XML, links the invoice and asks nothing number by number', async () => {
    const env = await setup({ records: [record(), record({ documentId: 'vt-2', invoiceNumber: '2026171', sentAt: '2026-12-11T09:00:00Z', statusDateTime: '2026-12-11T09:00:20Z' })], named: false });
    const doc = await env.store.insert('documents', invoice());
    await env.store.insert('documents', invoice({ number: '2026172' }));
    const result = await env.service.syncSent();
    expect(result).toMatchObject({ linked: 1, missing: ['2026171'], conflicts: [] });
    expect(env.store.get('documents', doc.id).peppol).toMatchObject({ status: 'DELIVERED', external: true, providerMessageId: 'vt-1' });
    expect(xmlReads(env)).toHaveLength(2);
    expect(numberAsked(env)).toHaveLength(0);
    // Read once per run of the app: the next read of the list fetches no XML again.
    env.setClock('2026-12-17T12:30:00.000Z');
    await env.service.syncSent();
    expect(xmlReads(env)).toHaveLength(2);
  });

  it('takes the number of a record the app already follows from its document, without reading the XML', async () => {
    const env = await setup({ records: [record({ status: 'submitted', deliveredAt: null })], named: false });
    const doc = await env.store.insert('documents', invoice({ peppol: { direction: 'OUT', status: 'ACCEPTED', revision: 0, external: true, providerId: 'verteco', providerMessageId: 'vt-1', sentAt: '2026-12-10T10:05:00Z', errors: [] } }));
    env.server.state.records[0].status = 'delivered';
    const result = await env.service.syncSent();
    expect(result).toMatchObject({ linked: 1 });
    expect(env.store.get('documents', doc.id).peppol.status).toBe('DELIVERED');
    expect(xmlReads(env)).toHaveLength(0);
  });
});

describe('the newest first under the cap', () => {
  const store = (docs) => ({
    readOnly: false, company: () => ({ id: 'c1' }), list: (c) => (c === 'documents' ? docs : []),
    get: (_, id) => docs.find(d => d.id === id), update: async (_, id, patch) => Object.assign(docs.find(d => d.id === id), patch)
  });
  const connection = (adapter) => async () => ({ adapter, provider: { id: 'verteco' } });

  it('reads the XML of the latest record first', async () => {
    const docs = [invoice({ id: 'd1', number: '2026001', issueDate: '2026-01-05' }), invoice({ id: 'd2', number: '2026380', issueDate: '2026-12-17' })];
    const read = [];
    const adapter = {
      sent: async () => ({ items: [{ id: 'old', status: 'delivered', at: '2026-01-05T10:00:00Z' }, { id: 'new', status: 'delivered', at: '2026-12-17T10:00:00Z' }], next: null }),
      sentNumber: async (id) => { read.push(id); return id === 'new' ? '2026380' : '2026001'; }
    };
    const result = await createSentSync({ store: store(docs), connect: connection(adapter), now: () => '2026-12-17T16:00:00.000Z', maxQueries: 1 }).run();
    expect(read).toEqual(['new']);
    expect(result.linked).toBe(1);
    expect(docs.find(d => d.id === 'd2').peppol).toMatchObject({ status: 'DELIVERED', providerMessageId: 'new' });
  });

  it('asks number by number from the newest invoice when no XML can be read', async () => {
    const docs = [invoice({ id: 'd1', number: '2026001', issueDate: '2026-01-05' }), invoice({ id: 'd2', number: '2026380', issueDate: '2026-12-17' })];
    const asked = [];
    const adapter = {
      sent: async ({ invoiceNumber }) => {
        if (!invoiceNumber) return { items: [{ id: 'x', status: 'delivered', at: '2026-12-17T10:00:00Z' }], next: null };
        asked.push(invoiceNumber);
        return { items: invoiceNumber === '2026380' ? [{ id: 'x', status: 'delivered', at: '2026-12-17T10:00:00Z' }] : [], next: null };
      }
    };
    const result = await createSentSync({ store: store(docs), connect: connection(adapter), now: () => '2026-12-17T16:00:00.000Z', maxQueries: 1 }).run();
    expect(asked).toEqual(['2026380']);
    expect(result).toMatchObject({ linked: 1, deferred: 1 });
  });
});

describe('a failed read of the XML', () => {
  it('is not taken for an answer: the number is asked by itself and the XML read again next time', async () => {
    const env = await setup({ records: [record()], named: false });
    const doc = await env.store.insert('documents', invoice());
    env.server.state.fail = { status: 500, path: 'document/sent/vt-1/xml', times: 1 };
    const result = await env.service.syncSent();
    expect(result).toMatchObject({ linked: 1 });
    expect(numberAsked(env).map(r => new URLSearchParams(r.path.split('?')[1]).get('invoiceNumber'))).toEqual(['2026170']);
    expect(env.store.get('documents', doc.id).peppol.status).toBe('DELIVERED');
  });
});

describe('records whose number is not known', () => {
  it('still let a number be asked by itself, so a delivered record without XML is not hidden by a later refused one', async () => {
    const env = await setup({ named: false, records: [
      record({ documentId: 'vt-b', wiped: true, status: 'delivered', sentAt: '2026-12-10T10:05:00Z', statusDateTime: '2026-12-10T10:05:20Z' }),
      record({ documentId: 'vt-a', status: 'rejected', statusReason: 'duplicate', deliveredAt: null, sentAt: '2026-12-12T08:00:00Z', statusDateTime: '2026-12-12T08:00:05Z' })
    ] });
    const doc = await env.store.insert('documents', invoice());
    await env.service.syncSent();
    expect(env.store.get('documents', doc.id).peppol).toMatchObject({ status: 'DELIVERED', providerMessageId: 'vt-b', external: true });
    expect(numberAsked(env).map(r => new URLSearchParams(r.path.split('?')[1]).get('invoiceNumber'))).toEqual(['2026170']);
  });

  it('keep reading the others when one document refuses its XML, and do not ask for that one again', async () => {
    const env = await setup({ named: false, records: [
      record(),
      record({ documentId: 'vt-2', invoiceNumber: '2026171', sentAt: '2026-12-11T09:00:00Z', statusDateTime: '2026-12-11T09:00:20Z' })
    ] });
    const doc = await env.store.insert('documents', invoice());
    env.server.state.fail = { status: 410, path: 'document/sent/vt-2/xml' };
    await env.service.syncSent();
    expect(env.store.get('documents', doc.id).peppol.status).toBe('DELIVERED');
    expect(xmlReads(env).map(r => r.path)).toEqual(['document/sent/vt-2/xml', 'document/sent/vt-1/xml']);
    env.setClock('2026-12-17T12:30:00.000Z');
    await env.service.syncSent();
    expect(xmlReads(env)).toHaveLength(2);
  });

  it('read the number from an XML wrapped in JSON as well', async () => {
    const env = await setup({ records: [record()], named: false });
    const handle = env.server.handle;
    env.server.handle = async (req) => {
      if (req.path !== 'document/sent/vt-1/xml') return handle(req);
      return mockResponse(200, { payload: Buffer.from('<Invoice><cbc:ID>2026170</cbc:ID></Invoice>').toString('base64'), payloadFormat: 'XML' });
    };
    const doc = await env.store.insert('documents', invoice());
    await env.service.syncSent();
    expect(env.store.get('documents', doc.id).peppol.status).toBe('DELIVERED');
    expect(numberAsked(env)).toHaveLength(0);
  });
});

describe('the number in a UBL document', () => {
  it('is never a later ID when the first one is empty, in CDATA or behind a comment', () => {
    expect(ublNumber('<Invoice><!-- <cbc:ID>no</cbc:ID> --><cbc:ID><![CDATA[2026/1 & 2]]></cbc:ID><cac:OrderReference><cbc:ID>ORD</cbc:ID></cac:OrderReference></Invoice>')).toBe('2026/1 & 2');
    expect(ublNumber('<Invoice><cbc:ID/><cac:OrderReference><cbc:ID>ORD</cbc:ID></cac:OrderReference></Invoice>')).toBeNull();
    expect(ublNumber('<Invoice><cbc:ID>  </cbc:ID><cbc:ID>ORD</cbc:ID></Invoice>')).toBeNull();
    expect(ublNumber('<Invoice><cbc:ID>FA&#47;2026&amp;lt;1</cbc:ID></Invoice>')).toBe('FA/2026&lt;1');
  });

  it('is the first cbc:ID outside the extensions, with any prefix', () => {
    const xml = '<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"><ext:UBLExtensions><ext:UBLExtension><cbc:ID>sig</cbc:ID></ext:UBLExtension></ext:UBLExtensions><cbc:CustomizationID>x</cbc:CustomizationID><cbc:ID> FA 2026/7 &amp; 1 </cbc:ID><cac:OrderReference><cbc:ID>o</cbc:ID></cac:OrderReference></Invoice>';
    expect(ublNumber(xml)).toBe('FA 2026/7 & 1');
    expect(ublNumber('<CreditNote><ID schemeID="x">D-5</ID></CreditNote>')).toBe('D-5');
    expect(ublNumber('<Invoice/>')).toBeNull();
  });
});
