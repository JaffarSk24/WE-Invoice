// The eKasa receipt id or the OKP read from the printed text of a receipt
// whose QR code could not be read (a crumpled or faded slip). OCR mixes up
// letters and digits, so characters that can never be hex digits are
// mapped back (O -> 0, I -> 1, S -> 5 ...); B and D are valid hex and stay.
// An id is taken only when exactly 32 hex digits remain: eKasa itself is
// the check, a misread id is simply not found there.

const CONFUSED = { O: '0', Q: '0', o: '0', I: '1', l: '1', '|': '1', '!': '1', S: '5', s: '5', Z: '2', z: '2', G: '6' };

// One character as a hex digit, or null when it cannot be one.
function hexOf(ch) {
  const c = CONFUSED[ch] || ch;
  return /^[0-9A-Fa-f]$/.test(c) ? c.toUpperCase() : null;
}

const plain = (text) => String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');

// The hex digits of a run of tokens after a prefix: whole tokens only, at
// most one line break between them, exactly 32 digits at a token end.
function hexRun(rest) {
  let out = '';
  let breaks = 0;
  let tail = rest;
  for (let i = 0; i < 8; i += 1) {
    const m = tail.match(/^([ \t]*\r?\n?[ \t]*)([^\s]+)/);
    if (!m) break;
    if (m[1].includes('\n')) breaks += 1;
    if (breaks > 1) break;
    const word = m[2].replace(/[.,;:)]+$/, '');
    const digits = [...word].map(hexOf);
    if (digits.some(d => d === null)) break;
    out += digits.join('');
    if (out.length >= 32 || m[2] !== word) break;
    tail = tail.slice(m[0].length);
  }
  return out.length === 32 ? out : null;
}

const PREFIX = /(^|[^0-9A-Za-z])([OoVvQ0])([ \t]*[-\u2010-\u2015_][ \t]*|[ \t]+|)(?=[0-9A-Za-z|!])/g;
const LABEL = /id\s*dokladu\s*:?\s*$/i;

function onlineCandidates(text) {
  const found = [];
  for (const m of text.matchAll(PREFIX)) {
    const start = m.index + m[1].length;
    const before = plain(text.slice(Math.max(0, start - 30), start));
    const labelled = LABEL.test(before);
    const separated = /[-\u2010-\u2015_]/.test(m[3]);
    // A bare 0 or Q glued to hex is too common in other numbers: it needs a dash or the label.
    if (!labelled && !separated && !/[OV]/.test(m[2])) continue;
    const digits = hexRun(text.slice(start + 1 + m[3].length));
    if (!digits) continue;
    found.push({ receiptId: `${/[Vv]/.test(m[2]) ? 'V' : 'O'}-${digits}`, labelled });
  }
  return found;
}

function pickOnline(text) {
  const all = onlineCandidates(text);
  const ids = [...new Set(all.map(c => c.receiptId))];
  if (ids.length === 1) return ids[0];
  const labelled = [...new Set(all.filter(c => c.labelled).map(c => c.receiptId))];
  return labelled.length === 1 ? labelled[0] : null;
}

const OKP = /OKP\s*:?\s*((?:[0-9A-Za-z|!]{8}[ \t]*[-\u2010-\u2015_][ \t]*){4}[0-9A-Za-z|!]{8})(?![0-9A-Za-z])/i;

function okpOf(text) {
  const m = OKP.exec(text);
  if (!m) return null;
  const groups = m[1].split(/[ \t]*[-\u2010-\u2015_][ \t]*/).map(g => [...g].map(hexOf));
  if (groups.length !== 5 || groups.some(g => g.length !== 8 || g.some(d => d === null))) return null;
  return groups.map(g => g.join('')).join('-');
}

/** The code of the cash register a receipt prints (17 digits), or null. */
export function registerCodeOf(text) {
  const m = plain(text).match(/kod\s+(?:pokladnice|orp)\s*:?\s*((?:\d[ \t]?){17})(?!\d)/i);
  return m ? m[1].replace(/\D/g, '') : null;
}

// The rest of an offline receipt as printed: register code, time, number.
function offlineDetails(text) {
  const t = plain(text);
  const out = {};
  const code = registerCodeOf(text);
  if (code) out.cashRegisterCode = code;
  const when = t.match(/(\d{1,2})\.\s?(\d{1,2})\.\s?(\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (when) {
    const p = (v) => String(v || '0').padStart(2, '0');
    out.issueDate = `${when[3]}-${p(when[2])}-${p(when[1])}`;
    out.issueTime = `${p(when[4])}:${p(when[5])}:${p(when[6])}`;
  }
  const number = t.match(/(?:cislo\s+dokladu|por\.\s*c\.)\s*:?\s*(\d{1,12})(?!\d)/i);
  if (number) out.receiptNumber = number[1];
  return out;
}

/**
 * The eKasa receipt printed in a text (PDF text layer or OCR).
 * @param {string} text
 * @param {{total?: string}} [hint]  the total read from the same text, kept as the amount of an offline receipt
 * @returns {{kind: 'ONLINE', receiptId: string, source: 'text'}|{kind: 'OFFLINE', receiptId: null, okp: string,
 *   cashRegisterCode?: string, issueDate?: string, issueTime?: string, receiptNumber?: string, amount?: string, source: 'text'}|null}
 */
export function receiptFromText(text, hint = {}) {
  const s = String(text || '');
  if (!s.trim()) return null;
  const receiptId = pickOnline(s);
  if (receiptId) return { kind: 'ONLINE', receiptId, source: 'text' };
  const okp = okpOf(s);
  if (!okp) return null;
  const out = { kind: 'OFFLINE', receiptId: null, okp, ...offlineDetails(s), source: 'text' };
  if (hint.total) out.amount = String(hint.total);
  return out;
}
