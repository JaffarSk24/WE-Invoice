// Adapter of SAPI-SK v1.0, the common API of Slovak Peppol providers
// (www.sapi-sk.sk). Works for every provider with sapiSk YES: client_id and
// client_secret give a JWT (POST auth/token), documents go out as UBL in
// {metadata, payload} (POST document/send) and come in through polling
// (GET document/receive) and acknowledge. The participant id 0245:<DIČ>
// rides in X-Peppol-Participant-Id. ACCEPTED means technical receipt only;
// SAPI-SK has no delivery status, so status() is not offered.
import { PeppolError } from '../errors.js';
import { cachedToken, dropToken } from '../token-cache.js';
import { unsupported, peppolDocumentTypeId, PEPPOL_PROCESS_ID, payloadText } from './interface.js';

const PAGE = 50;

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/**
 * The document's own number in a UBL invoice or credit note: the first ID
 * element outside comments and the extensions. Null when that element is
 * empty: a later ID (an order, a contract) is never taken instead.
 */
export function ublNumber(xml) {
  const text = String(xml || '').replace(/<!--[\s\S]*?-->/g, '').replace(/<([\w.-]+:)?UBLExtensions\b[\s\S]*?<\/([\w.-]+:)?UBLExtensions>/g, '');
  const m = /<(?:[\w.-]+:)?ID(?:\s[^>]*?)?(\/)?>/.exec(text);
  if (!m || m[1]) return null;
  const rest = text.slice(m.index + m[0].length);
  const end = rest.search(/<\/(?:[\w.-]+:)?ID\s*>/);
  if (end < 0) return null;
  const inner = rest.slice(0, end).replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_, raw) => raw.replace(/&/g, '&amp;').replace(/</g, '&lt;'));
  if (/</.test(inner)) return null;
  const value = inner.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e) => (e[0] === '#'
    ? String.fromCodePoint(parseInt(e[1].toLowerCase() === 'x' ? e.slice(2) : e.slice(1), e[1].toLowerCase() === 'x' ? 16 : 10))
    : ENTITIES[e.toLowerCase()])).trim();
  return value || null;
}

// The XML of a sent document: the bare UBL, or (another provider) wrapped in JSON like a received one.
function sentXml(text) {
  const trimmed = text.trimStart();
  if (!trimmed.startsWith('{')) return text;
  try {
    const body = JSON.parse(trimmed);
    const root = body?.payload && typeof body.payload === 'object' ? body.payload : body;
    return payloadText(root?.payload ?? root?.xml ?? null) || '';
  } catch {
    return '';
  }
}

/**
 * @param {{client: object, credentials: {clientId: string, clientSecret: string}, participantId: string,
 *   prefix?: string, now?: () => string}} options
 *   prefix: path before the SAPI-SK paths when the base URL does not include it (e.g. "sapi/v1");
 *   sentList: the provider lists sent documents (GET document/sent, Verteco only; others never get sent())
 */
export function createSapiSkAdapter({ client, credentials, participantId, prefix = '', sentList = false, now = () => new Date().toISOString() }) {
  if (!credentials?.clientId || !credentials?.clientSecret) throw new PeppolError('PEPPOL_NO_CREDENTIALS', 'client id and secret are required');
  const p = (path) => (prefix ? `${prefix.replace(/\/+$/, '')}/${path}` : path);
  const tokenKey = `${client.provider.id}|${client.sandbox ? 'sandbox' : 'prod'}|${client.base || ''}|${credentials.clientId}`;

  const token = () => cachedToken(tokenKey, async () => {
    const { body } = await client.request({
      method: 'POST', path: p('auth/token'),
      json: { grant_type: 'client_credentials', client_id: credentials.clientId, client_secret: credentials.clientSecret }
    });
    if (!body?.access_token) throw new PeppolError('PEPPOL_BAD_RESPONSE', 'token answer without access_token');
    return { token: body.access_token, expiresInMs: Number(body.expires_in) * 1000 };
  });

  async function call(req) {
    const headers = { 'x-peppol-participant-id': participantId, ...(req.headers || {}) };
    try {
      return await client.request({ ...req, headers, auth: `Bearer ${await token()}` });
    } catch (error) {
      if (error.code !== 'PEPPOL_AUTH') throw error;
      // An expired or revoked token: sign in once more before giving up.
      dropToken(tokenKey);
      return client.request({ ...req, headers, auth: `Bearer ${await token()}` });
    }
  }

  function listOf(body) {
    const root = body?.payload && Array.isArray(body.payload.documents) ? body.payload : body;
    const docs = Array.isArray(root?.documents) ? root.documents : [];
    return { docs, next: root?.nextPageToken || root?.next_page_token || null };
  }

  const iso = (v) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v) ? v : null);
  function sentRow(d) {
    const status = String(d?.status || '').toLowerCase();
    const at = iso(d?.statusDateTime) || iso(d?.sentAt) || iso(d?.creationDateTime);
    return {
      id: d?.documentId || d?.providerDocumentId || d?.id || null,
      invoiceNumber: d?.invoiceNumber ?? null,
      receiverId: d?.receiverParticipantId || d?.receiverId || null,
      status,
      reason: d?.statusReason || d?.statusDetail || null,
      sentAt: iso(d?.sentAt) || iso(d?.creationDateTime) || at,
      deliveredAt: iso(d?.deliveredAt) || (status === 'delivered' ? at : null),
      at
    };
  }

  // Documents this company sent (GET document/sent, a Verteco extension of
  // SAPI-SK; also those sent from the provider's portal or another
  // program). Null when the provider has no such list (404, 405, 501).
  async function sent({ cursor = null, since = null, invoiceNumber = null } = {}) {
    const query = new URLSearchParams({ limit: '200' });
    if (since) query.set('since', since);
    if (invoiceNumber) query.set('invoiceNumber', invoiceNumber);
    if (cursor) query.set('pageToken', cursor);
    let body;
    try {
      ({ body } = await call({ method: 'GET', path: p(`document/sent?${query}`) }));
    } catch (error) {
      if (error.code === 'PEPPOL_NOT_FOUND' || [404, 405, 501].includes(error.status)) return null;
      throw error;
    }
    const { docs, next } = listOf(body);
    const items = docs.map(sentRow).filter(r => r.id);
    // A provider that ignored the number asked for gives no answer about it.
    if (invoiceNumber && items.some(r => r.invoiceNumber && r.invoiceNumber !== invoiceNumber)) return null;
    return { items, next };
  }

  // The number of one sent document (cbc:ID of its UBL), read from the XML the
  // provider keeps (GET document/sent/{id}/xml): the list itself carries no
  // number. Null when the content is gone (retention) or unreadable.
  async function sentNumber(id) {
    let body;
    try {
      ({ body } = await call({ method: 'GET', path: p(`document/sent/${encodeURIComponent(id)}/xml`), headers: { accept: 'application/xml' }, raw: true }));
    } catch (error) {
      if (error.code === 'PEPPOL_NOT_FOUND' || error.status === 404) return null;
      throw error;
    }
    return ublNumber(sentXml(typeof body === 'string' ? body : new TextDecoder().decode(body)));
  }

  return {
    ...(sentList ? { sent, sentNumber } : {}),
    id: 'sapi-sk',
    capabilities: () => ({ send: true, receive: true, ack: true, status: false, validate: false, maxAttachmentBytes: null }),
    async test() {
      await call({ method: 'GET', path: p('document/receive?limit=1&status=RECEIVED') });
      return { ok: true };
    },
    async send({ xml, rootName, documentId, idempotencyKey, receiverId }) {
      const { body } = await call({
        method: 'POST', path: p('document/send'),
        headers: idempotencyKey ? { 'idempotency-key': idempotencyKey } : {},
        json: {
          metadata: {
            documentId, documentTypeId: peppolDocumentTypeId(rootName), processId: PEPPOL_PROCESS_ID,
            senderParticipantId: participantId, receiverParticipantId: receiverId, creationDateTime: now()
          },
          payload: xml, payloadFormat: 'XML', payloadEncoding: 'UTF-8'
        }
      });
      const status = String(body?.status || '').toUpperCase();
      if (status && status !== 'ACCEPTED' && status !== 'RECEIVED') throw new PeppolError('PEPPOL_VALIDATION', `send answered ${status}`, { detail: body?.message || null });
      // Verteco answers providerDocumentId, the plain SAPI-SK answer documentId.
      return { providerMessageId: body?.providerDocumentId || body?.documentId || documentId, status: 'ACCEPTED' };
    },
    status: unsupported('status'),
    async receive({ cursor = null } = {}) {
      const query = `limit=${PAGE}&status=RECEIVED${cursor ? `&pageToken=${encodeURIComponent(cursor)}` : ''}`;
      const { body } = await call({ method: 'GET', path: p(`document/receive?${query}`) });
      const { docs, next } = listOf(body);
      return {
        items: docs.map(d => ({ id: d.documentId || d.id, senderId: d.senderParticipantId || null, receivedAt: d.creationDateTime || null })).filter(d => d.id),
        next
      };
    },
    async fetch(id) {
      const { body } = await call({ method: 'GET', path: p(`document/receive/${encodeURIComponent(id)}`) });
      const root = body?.payload && typeof body.payload === 'object' ? body.payload : body;
      const xml = payloadText(root?.payload ?? (typeof body === 'string' ? body : null));
      if (!xml) throw new PeppolError('PEPPOL_BAD_RESPONSE', 'received document without XML payload');
      return { xml };
    },
    // The provider's picture of a received document as PDF (Verteco: the
    // supplier's own PDF when the XML has one, else one it renders, with
    // the payment QR). Not part of SAPI-SK 1.0 itself: a provider without
    // it answers 404, which means no picture.
    async visual(id) {
      try {
        const { headers, body } = await call({ method: 'GET', path: p(`document/receive/${encodeURIComponent(id)}/pdf`), headers: { accept: 'application/pdf' }, raw: true });
        if (!body || !body.length || body[0] !== 0x25) return null;
        return { bytes: body, source: headers['x-verteco-pdf-source'] || null };
      } catch (error) {
        if (error.code === 'PEPPOL_NOT_FOUND' || error.status === 404 || error.code === 'PEPPOL_UNSUPPORTED') return null;
        throw error;
      }
    },
    async ack(id) {
      await call({ method: 'POST', path: p(`document/receive/${encodeURIComponent(id)}/acknowledge`) });
    },
    validate: unsupported('validate')
  };
}
