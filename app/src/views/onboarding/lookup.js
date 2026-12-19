// Company details by IČO from the gateway (GET /v1/company/sk/{ico},
// CompanyLookup in gateway/openapi.yaml). Only the transport talks to the
// network; this module maps the answer onto the wizard draft.
import { CoreError } from '@we-invoice/core';

const LEGAL_FORMS = new Set(['FO_ZIVNOST', 'SRO', 'AS', 'NGO', 'OTHER']);

// Folded to plain letters, so the patterns need no diacritics.
const fold = (v) => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

// The legal form a text names, or null.
function formOfText(text) {
  if (/s\.\s*r\.\s*o|spol.*s r/.test(text)) return 'SRO';
  if (/a\.\s*s\.|akciov/.test(text)) return 'AS';
  if (/podnikate|zivnos|fyzick/.test(text)) return 'FO_ZIVNOST';
  if (/obciansk|nezisk|nadac/.test(text)) return 'NGO';
  return null;
}

// The legal form at the end of a company name ("... s. r. o.", "... spol. s r.o.", "... a. s."), or null. The
// register search answers without the legal form, while the name always carries it for a company.
function formOfName(name) {
  const text = fold(name);
  if (/(s\.\s*r\.\s*o\.?|spol\.\s*s\s*r\.\s*o\.?)$/.test(text)) return 'SRO';
  if (/\ba\.\s*s\.?$/.test(text)) return 'AS';
  return null;
}

// The legal form of the answer, else a guess from its text, else from the name, else OTHER.
export function mapLegalForm(lookup) {
  if (lookup.legalForm && lookup.legalForm !== 'OTHER' && LEGAL_FORMS.has(lookup.legalForm)) return lookup.legalForm;
  return formOfText(fold(lookup.legalFormText)) || formOfName(lookup.name) || 'OTHER';
}

// The street with its numbers; the register gives the orientation number 0 when a building has none, which is no number.
const streetOf = (street) => String(street || '').replace(/\/0$/, '');

export function lookupToDraft(lookup) {
  const address = lookup.address || {};
  return {
    name: lookup.name || '',
    ico: lookup.ico || '',
    dic: lookup.dic || '',
    icDph: lookup.icDph || '',
    registerEntry: lookup.registerEntry || '',
    legalForm: mapLegalForm(lookup),
    vatMode: lookup.icDph ? 'PAYER' : 'NONPAYER',
    address: { street: streetOf(address.street), city: address.city || '', zip: address.zip || '', country: address.country || lookup.country || 'SK' }
  };
}

// Throws CoreError with a code the interface can translate:
// COMPANY_NOT_FOUND, UPSTREAM_UNAVAILABLE, OFFLINE.
export async function lookupCompany(transport, ico) {
  if (!/^\d{6,8}$/.test(ico)) throw new CoreError('ICO_FORMAT', `Bad company id ${ico}`);
  let response;
  try {
    response = await transport.http({ url: transport.gatewayUrl(`/v1/company/sk/${ico}`), method: 'GET', timeoutMs: 15000 });
  } catch (e) {
    const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
    throw new CoreError(offline ? 'OFFLINE' : 'UPSTREAM_UNAVAILABLE', `Company lookup failed: ${e && e.message}`);
  }
  if (response.status === 404) throw new CoreError('COMPANY_NOT_FOUND', `Company id ${ico} not found`);
  if (!response.ok) throw new CoreError('UPSTREAM_UNAVAILABLE', `Company lookup answered ${response.status}`);
  const data = await response.json();
  if (!data || typeof data !== 'object' || !data.name) throw new CoreError('UPSTREAM_UNAVAILABLE', 'Company lookup answer has no name');
  return lookupToDraft(data);
}
