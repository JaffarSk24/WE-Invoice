// Shared set-up of the tests of the provider's list of sent documents.
import { Store } from '../../../app/src/store/store.js';
import { memoryAdapter } from '../../../app/src/store/local.js';
import { createSapiProvider, createMockTransport } from '../../../app/src/peppol/mock-provider.js';
import { createPeppolService } from '../../../app/src/peppol/service.js';
import { saveCredentials } from '../../../app/src/peppol/credentials.js';
import { findProvider } from '../../../app/src/peppol/providers.js';
import { dropAllTokens } from '../../../app/src/peppol/token-cache.js';

export const COMPANY = {
  name: 'Gama Obchod a.s.', legalForm: 'AS', taxpayerType: 'PO', vatMode: 'PAYER', accountingMode: 'NONE',
  ico: '35000031', dic: '2020000026', icDph: 'SK2020000026', registerEntry: 'OR MS Bratislava III, Sa 1/B', address: { street: 'Dlhá 22', city: 'Košice', zip: '04001', country: 'SK' },
  bankAccounts: [{ id: 'acc', iban: 'SK3112000000198742637541', currency: 'EUR', isDefault: true }],
  peppol: { providerId: 'verteco', enabled: true, sandbox: false, participantId: '0245:2020000026' }
};
export const BUYER = { name: 'Alfa Softvér s.r.o.', ico: '35000007', dic: '2020000004', icDph: 'SK2020000004', address: { country: 'SK' } };
export const invoice = (fields = {}) => ({
  kind: 'INVOICE', status: 'ISSUED', number: '2026170', issueDate: '2026-12-10', taxDate: '2026-12-10', dueDate: '2026-12-24', currency: 'EUR',
  buyer: BUYER, lines: [{ id: 'l1', name: 'Služba', qty: '1', unitPrice: '100', vatCategory: 'S', vatRate: '23' }], ...fields
});
export const record = (fields = {}) => ({
  documentId: 'vt-1', invoiceNumber: '2026170', receiverParticipantId: '0245:2020000004', status: 'delivered',
  sentAt: '2026-12-10T10:05:00Z', deliveredAt: '2026-12-10T10:05:20Z', statusDateTime: '2026-12-10T10:05:20Z', ...fields
});

export async function setup(provider = {}) {
  dropAllTokens();
  const store = new Store({ adapter: memoryAdapter() });
  await store.open();
  const company = await store.createCompany(COMPANY);
  const server = createSapiProvider(provider);
  const transport = createMockTransport({ platform: 'desktop', providers: { verteco: server }, bases: { verteco: 'https://peppol.verteco.digital/sapi' } });
  await saveCredentials(transport, company.id, findProvider('verteco'), { clientId: 'client', clientSecret: 'secret' });
  let clock = '2026-12-17T12:00:00.000Z';
  const service = createPeppolService({ getStore: () => store, transport, emit: () => {}, archive: { saveXml: async () => 'x' }, now: () => clock });
  const sentAsked = () => server.state.requests.filter(r => r.path.startsWith('document/sent?'));
  return { store, server, service, sentAsked, setClock: (c) => { clock = c; } };
}
