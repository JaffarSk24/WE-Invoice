// The buyer in the text of an invoice, read the way the supplier is: the
// block that starts at the buyer's label ("Odberateľ", "Customer") gives
// the name, the address and the identifiers (IČO, DIČ, IČ DPH, by their
// checksums, never by the label alone). The user's own company is skipped:
// on a received invoice the buyer is the company itself, on an invoice the
// company issued it is the other side.
import { findAll, fold } from './text-scan.js';
import { LABELS, ID_LABELS } from './text-labels.js';
import { classifyId, normalizeId, isOwn } from './party.js';
import { setField } from './result.js';

const MAX_LINES = 9;
// Where the buyer's block ends: the register line, the dates, the payment block, the items.
const END = /^(mestsky sud|okresny sud|krajsky sud|obchodny register|zapisan|zapis |datum|bankov|iban|swift|variabiln|konstantn|symbol|fakturujeme|oznacenie|polozk|popis|sposob|forma uhrady|splatnost|dodavatel|supplier|seller|predavajuci)/;
const COUNTRIES = [
  ['SK', /^(slovensko|slovenska republika|slovakia|slovak republic)$/],
  ['CZ', /^(cesko|ceska republika|czechia|czech republic)$/],
  ['AT', /^(rakusko|osterreich|austria)$/],
  ['DE', /^(nemecko|deutschland|germany)$/],
  ['HU', /^(madarsko|magyarorszag|hungary)$/],
  ['PL', /^(polsko|polska|poland)$/]
];

const runs = (line) => line.split(/ {2,}/).map(s => s.trim()).filter(Boolean);

// A line that is itself a label ("E-mail:", "IČO: ...", "Kontaktné údaje") is no name or street.
const LABELLED = /^(e-?mail|tel|telefon|ico|ic|dic|ic dph|iban|kontaktne|web|www|fax|mobil)\b|:\s*$/;

/** The buyer's label: the lines, the line it stands on, its column and what follows it on that line. */
function blockOf(scan) {
  const hits = LABELS.buyer.flatMap(l => findAll(scan.folded, `(?:^|[^a-z])(${l})\\b[ \\t]*:?`));
  if (!hits.length) return null;
  const hit = hits.sort((a, b) => a.index - b.index)[0];
  const labelStart = scan.folded.indexOf(hit.groups[0], hit.index);
  const lineStart = scan.folded.lastIndexOf('\n', labelStart) + 1;
  const lines = scan.text.split('\n');
  const first = scan.text.slice(0, lineStart).split('\n').length - 1;
  const rest = lines[first].slice(labelStart - lineStart + hit.groups[0].length).replace(/^[ \t]*:?/, '');
  return { lines, folded: scan.folded.split('\n'), first, column: labelStart - lineStart, rest };
}

/** The line cut to the buyer's column when the label shared its line with another party's block. */
function inColumn(line, column) {
  if (column <= 0) return line;
  return findAll(line, '\\S+(?: \\S+)*').filter(h => h.index >= column - 4).map(h => h.match).join('  ');
}

function idsOf(lines, ctx) {
  const found = {};
  for (const line of lines) {
    const f = fold(line);
    for (const label of Object.values(ID_LABELS)) {
      for (const hit of findAll(f, `(?:^|[^a-z])${label}[ \\t]*[:.]?[ \\t]*([a-z]{2}[ \\t]?[0-9a-z]{2,13}|\\d[\\d ]{4,11}\\d)`)) {
        const raw = line.slice(hit.end - hit.groups[0].length, hit.end);
        const kind = classifyId(raw);
        const value = kind && normalizeId(kind, raw);
        if (kind && !found[kind] && !isOwn(ctx.company, kind, value)) found[kind] = value;
      }
    }
  }
  if (!found.dic && found.icDph && found.icDph.startsWith('SK')) found.dic = found.icDph.slice(2);
  return found;
}

/**
 * The buyer's name, address and identifiers from the text of an invoice.
 */
export function findBuyer(scan, result, ctx) {
  const block = blockOf(scan);
  if (!block) return;
  const { lines, folded, first, column } = block;
  const taken = [];
  for (let i = first + 1; i < Math.min(lines.length, first + 1 + MAX_LINES); i++) {
    if (END.test(folded[i].trim())) break;
    taken.push(inColumn(lines[i], column));
  }
  const body = [block.rest.trim() ? runs(block.rest)[0] : null, ...taken].filter(l => l !== null && l !== '');
  const text = (line) => runs(line)[0] || '';
  const named = body.findIndex(l => /[A-Za-zÀ-ɏ]{2}/.test(text(l)) && !LABELLED.test(fold(text(l))) && !COUNTRIES.some(([, re]) => re.test(fold(text(l)))));
  const ids = idsOf(body, ctx);
  const own = ctx.company && ctx.company.name ? fold(ctx.company.name).trim() : null;
  const name = named >= 0 ? text(body[named]).slice(0, 200) : '';
  // The company's own name in the block says it is the company's block: nothing of the other side is there.
  if (name && own && fold(name).trim() === own) return;
  if (name) setField(result, 'buyerName', name, ctx.source, 0.6);
  const rows = body.slice(named + 1).map(text).filter(l => l && !LABELLED.test(fold(l)));
  // "974 01 Banská Bystrica" or "Bratislava, 81109".
  const cityRow = rows.find(l => /^\d{3} ?\d{2}\s+\S/.test(l) || /\S,?\s+\d{3} ?\d{2}$/.test(l));
  const street = rows.find(l => l !== cityRow && !COUNTRIES.some(([, re]) => re.test(fold(l))));
  const country = body.flatMap(l => runs(l)).map(r => COUNTRIES.find(([, re]) => re.test(fold(r)))).find(Boolean);
  if (name && (cityRow || street)) {
    const front = cityRow ? cityRow.match(/^(\d{3}) ?(\d{2})\s+(.+)$/) : null;
    const back = cityRow && !front ? cityRow.match(/^(.+?),?\s+(\d{3}) ?(\d{2})$/) : null;
    const [city, zip] = front ? [front[3], `${front[1]} ${front[2]}`] : back ? [back[1], `${back[2]} ${back[3]}`] : ['', ''];
    setField(result, 'buyerAddress', {
      street: street || '', city, zip,
      country: country ? country[0] : (ids.icDph || '').slice(0, 2) || 'SK'
    }, ctx.source, 0.6);
  }
  if (ids.ico) setField(result, 'buyerIco', ids.ico, ctx.source, 0.95);
  if (ids.dic) setField(result, 'buyerDic', ids.dic, ctx.source, 0.95);
  if (ids.icDph) setField(result, 'buyerIcDph', ids.icDph, ctx.source, 0.95);
}
