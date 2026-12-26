// What an item of a receipt is to the company: surely a cost of its work, or
// doubtful with the reason. The first rule that fits decides: food and drink
// are doubtful whatever was confirmed before; then the user's own decisions
// on the same item; the other built-in doubtful goods; the built-in sure
// ones; what the company's documents hold; anything else is asked once.
import { fold } from './text-scan.js';
import { ALCOHOL, DRINK, FOOD } from './item-words-food.js';
import { NOT_FOOD_PHRASES, NOT_FOOD_THINGS, TOBACCO, PERSONAL, DEPOSIT, NOT_DEPOSIT } from './item-words.js';
import { SURE, NOT_SURE } from './item-words-sure.js';

const PREPOSITIONS = 'na|do|pre|proti|k|ku';
const HAS_PREPOSITION = new RegExp(`(?:^| )(?:${PREPOSITIONS})(?: |$)`);
// "Filter na kavu", "noz na chlieb": what follows is only what the thing is for.
// A K before a digit is a part of a model code ("NXI-K1").
const PURPOSE = new RegExp(`^(.+?) (?!k \\d)(?:${PREPOSITIONS}) .*$`);

/** The name an item is remembered by: folded, spaces collapsed. */
export const itemKey = (name) => fold(String(name || '').normalize('NFC')).replace(/\s+/g, ' ').trim();

/** The words of a name: folded, letters and digits apart, everything else a space. */
export function itemText(name) {
  return itemKey(name).replace(/[^a-z0-9]+/g, ' ').replace(/([a-z])(?=\d)|(\d)(?=[a-z])/g, '$1$2 ').replace(/ +/g, ' ').trim();
}

const entries = (list) => list.split(',').map(w => w.trim().replace(/\s+/g, ' ')).filter(Boolean);
const pattern = (words, flags = '') => new RegExp(`(?:^| )(?:${words.map(w => w.replace(/\*/g, '[a-z0-9]*')).join('|')})(?= |$)`, flags);

// A list ready to match: an entry with a preposition reads the whole name, the others the name without its purpose.
export function reader(list) {
  const all = entries(list);
  const whole = all.filter(w => HAS_PREPOSITION.test(w));
  const head = pattern(all.filter(w => !HAS_PREPOSITION.test(w)));
  const full = whole.length ? pattern(whole) : null;
  return (text, cut = text) => head.test(cut) || Boolean(full && full.test(text));
}

const NOT_FOOD = pattern(entries(NOT_FOOD_PHRASES), 'g');
const isThing = reader(NOT_FOOD_THINGS);
const EATEN = [['ALCOHOL', reader(ALCOHOL)], ['DRINK', reader(DRINK)], ['FOOD', reader(FOOD)]];
const ALWAYS_ASKED = new Set(EATEN.map(([reason]) => reason));
const isGasBottle = reader(NOT_DEPOSIT);
const isDeposit = reader(DEPOSIT);
const isTobacco = reader(TOBACCO);
const isPersonal = reader(PERSONAL);
const isSure = reader(SURE);
const isUnsettled = reader(NOT_SURE);
// A litre price or a pump often leaves only this word of the name.
const ALONE = new Set(['natural', 'evo', 'wash', 'disk', 'papier']);

// The kind of food or drink a name tells, or null. `unclear`: a thing the word of food only describes ("saponat citron"); it is
// neither food nor surely a cost by itself, so the user is asked once.
function eaten(text) {
  const rest = text.replace(NOT_FOOD, ' ').replace(/ +/g, ' ').trim();
  const cut = rest.replace(PURPOSE, '$1');
  const hit = EATEN.find(([, reads]) => reads(rest, cut));
  if (!hit) return { reason: null, unclear: false };
  return isThing(rest, cut) ? { reason: null, unclear: true } : { reason: hit[0], unclear: false };
}

function otherDoubtful(text) {
  if (isTobacco(text)) return 'TOBACCO';
  if (isDeposit(text) && !isGasBottle(text)) return 'DEPOSIT';
  return isPersonal(text) ? 'PERSONAL' : null;
}

const sure = { sure: true, reason: null };
const doubtful = (reason) => ({ sure: false, reason });
const surely = (text) => ALONE.has(text) || (isSure(text) && !isUnsettled(text));
const memo = new Map();

/** The class of a name by the built-in lists alone. */
export function builtInClass(name) {
  const text = itemText(name);
  if (memo.has(text)) return memo.get(text);
  const food = eaten(text);
  const reason = food.reason || otherDoubtful(text);
  const found = reason ? doubtful(reason) : !food.unclear && surely(text) ? sure : doubtful('UNKNOWN');
  if (memo.size > 20000) memo.clear();
  memo.set(text, found);
  return found;
}

// Words of no trade: they stand on any item or receipt and tell nothing.
const GENERIC = new Set(`
  faktura faktury fakturu fakturacia zalohova objednavka objednavky uhrada uhrady platba platby nakup nakupu nakupy predaj tovar tovaru tovary material materialu sluzba sluzby sluzieb polozka polozky vyrobok ostatne
  rozne balenie baleni kusov dodavka dodavky dodanie naklady naklad doklad dokladu blocek pokladna pokladnica pokladne hotovost hotovostna kartou zlava zlavy akcia akciova akciovy cena cenova vratane zaokruhlenie
  mesiac mesacny mesacne rocny rocne januar februar marec april jun jul august september oktober november december
  velky velka velke stredny stredna stredne kratky kratka dlhy dlha siroky siroka cierna cierny cierne biela biely biele cervena cerveny cervene modra modry modre zelena zeleny zelene zlta sivy siva hneda hnedy farebny
  original classic klasik premium extra super light family standard special basic profi komplet univerzal univerzalny univerzalna sada nahradny nahradna domaci domaca slovensky slovenska slovensko slovakia bratislava kosice trnava nitra zilina
  spolocnost spolocnosti obchod obchodna predajna prevadzka stredisko firma firmy company group europe
`.trim().split(/\s+/));

// "TOVAR 23%", "PLU 12", "Odd. 1", "7": what a till prints for anything. Such a name says nothing about the next item called so.
const TILL_WORDS = new Set('dph plu kus kusy odd oddelenie sadzba skupina ostatny ostatna ine iny artikel zbozi sortiment zakladna znizena nezaradene nazov bez'.split(' '));
const isTillWord = (w) => GENERIC.has(w) || TILL_WORDS.has(w);
function isNameless(name) {
  const words = itemText(name).split(' ');
  if (words.some(w => (/^[a-z]{3,}$/.test(w) && !isTillWord(w)) || /^\d{6,}$/.test(w))) return false;
  return words.some(isTillWord) || !words.some(w => /[a-z]/.test(w));
}

/** The words of a text that may tell what an item is: five letters or more, not a generic one, none of `without`. */
export function tellingWords(text, without = []) {
  const skip = new Set(without.flatMap(t => itemText(t).split(' ')));
  return [...new Set(itemText(text).split(' '))].filter(w => /^[a-z]{5,}$/.test(w) && !GENERIC.has(w) && !skip.has(w));
}

function decided(key, reason, learned) {
  const last = learned?.decisions?.get(key);
  if (!last?.length) return null;
  if (!last[0]) return doubtful('LEFT_BEFORE');
  if (isNameless(key)) return null;
  return reason === 'UNKNOWN' || !reason || last[1] ? sure : null;
}

function fromDocuments(name, key, learned, { seller, company }) {
  if (!learned) return null;
  if (learned.leftNames.has(key)) return doubtful('LEFT_BEFORE');
  if (learned.names.has(key) && !isNameless(key)) return sure;
  const words = tellingWords(name, [seller?.name, company?.name].filter(Boolean));
  if (words.some(w => learned.leftWords.has(w) && !learned.countedWords.has(w))) return doubtful('LEFT_BEFORE');
  return words.some(w => learned.words.has(w)) ? sure : null;
}

/**
 * Whether an item of a receipt surely belongs to the company.
 * @param {string} name  the item name as eKasa gives it
 * @param {{learned?: object|null, seller?: {name?: string}, company?: {name?: string}}} [context]  learned: from
 *   learnFromPurchases; words of the seller's and of the company's own name tell nothing about an item
 * @returns {{sure: boolean, reason: string|null}}
 */
export function itemClass(name, { learned = null, seller = null, company = null } = {}) {
  const own = builtInClass(name);
  if (ALWAYS_ASKED.has(own.reason)) return own;
  const key = itemKey(name);
  if (!key) return own;
  const answer = decided(key, own.reason, learned);
  if (answer) return answer;
  if (own.reason !== 'UNKNOWN') return own;
  return fromDocuments(name, key, learned, { seller, company }) || own;
}
