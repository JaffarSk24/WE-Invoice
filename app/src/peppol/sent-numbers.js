// Which numbers the provider is asked about one by one. Its list of sent
// documents carries no numbers (Verteco), and the XML of a record may be
// gone. Such a record can only be one of the documents that went to its
// receiver, or of those issued around the day it was sent; only these
// numbers are asked, the nearest day first, each once per record. Asking
// every open invoice again and again is what a provider calls too often.
const HOUR_MS = 3600000;
const DAY_MS = 24 * HOUR_MS;
// The provider may still be filing a record this young: a number that found nothing is asked about it again.
const FRESH_MS = 2 * DAY_MS;
// A record that went to someone else than the buyer is worth a warning; looked for among the documents of these days.
const NEAR_DAYS = 10;

/** Refused for good (not sign-in, limits or the network): asking again gives the same. */
export function refusedForGood(error) {
  const status = Number(error.status || 0);
  return status >= 400 && status < 500 && ![401, 403, 408, 429].includes(status);
}

// The records without a number, found by receiver and by day instead of comparing every document with every record.
function indexOf(unnamed, digits) {
  const byReceiver = new Map();
  const byDay = new Map();
  const put = (map, key, record) => (map.has(key) ? map.get(key).push(record) : map.set(key, [record]));
  for (const record of unnamed.values()) {
    const time = Date.parse(record.sentAt || record.at || '');
    const row = { id: record.id, day: Number.isFinite(time) ? Math.floor(time / DAY_MS) : null };
    // A receiver not named may be any buyer.
    put(byReceiver, record.receiverId ? digits(record.receiverId) : '', row);
    if (row.day !== null) put(byDay, row.day, row);
  }
  return { byReceiver, byDay };
}

/**
 * @param {{adapter: object, companyId: string, at: string, unnamed: Map<string, object>, carriers: Map<string, object[]>, numbers: string[],
 *   buyerIds: (document: object) => string[], digits: (id: string) => string, cut: boolean, listedCount: number,
 *   asked: Map<string, Map<string, number>>, numberOf: Map<string, string>, known: Map<string, string|null>, maxQueries: number, askAgainMs: number}} o
 *   unnamed: the records without a number, by id; named ones leave it; carriers: the documents of each number;
 *   cut: the list was not read to its end, so any number may be missing from it;
 *   asked: when each number may be asked again, per record (ms, kept by the caller between runs);
 *   numberOf: the records of the list whose number is known;
 *   known: takes the number of each record an answer names (kept by the caller between runs)
 * @returns {Promise<{found: Map<string, object[]>, deferred: string[]}>}  the records of each number asked; the numbers left for later
 */
export async function askNumbers({ adapter, companyId, at, unnamed, carriers, numbers, buyerIds, digits, cut, listedCount, asked, numberOf, known, maxQueries, askAgainMs }) {
  const now = Date.parse(at);
  const found = new Map();
  const deferred = [];
  const { byReceiver, byDay } = indexOf(unnamed, digits);
  const today = Math.floor(now / DAY_MS);
  // The records a number may still be asked about: those of its buyer first, then the neighbours in time.
  const question = (number) => {
    const log = asked.get(`${companyId}|${number}`);
    const ids = new Set();
    let own = false;
    let distance = Infinity;
    const add = (id, mine, days) => {
      if (log && now < (log.get(id) ?? -Infinity)) return;
      ids.add(id);
      if (mine && !own) { own = true; distance = days; } else if (mine === own) distance = Math.min(distance, days);
    };
    for (const d of carriers.get(number) || []) {
      const issued = d.issueDate ? Math.floor(Date.parse(`${d.issueDate}T12:00:00Z`) / DAY_MS) : null;
      const away = (day) => (issued === null || day === null ? Number.MAX_VALUE : Math.abs(day - issued));
      if (cut) add('', true, away(today));
      for (const key of new Set([...buyerIds(d), ''])) for (const r of byReceiver.get(key) || []) add(r.id, true, away(r.day));
      if (issued !== null) for (let day = issued - NEAR_DAYS; day <= issued + NEAR_DAYS; day++) for (const r of byDay.get(day) || []) if (!ids.has(r.id)) add(r.id, false, away(r.day));
    }
    return { number, ids: [...ids], own, distance };
  };
  const waiting = numbers.map(question).filter(q => q.ids.length).sort((a, b) => (b.own - a.own) || (a.distance < b.distance ? -1 : a.distance > b.distance ? 1 : 0));
  let queries = 0;
  let stopped = false;
  for (const q of waiting) {
    const { number } = q;
    // An answer before this one may have named the record.
    const ids = q.ids.filter(id => !id || unnamed.has(id));
    if (!ids.length) continue;
    if (stopped || queries >= maxQueries) { deferred.push(number); continue; }
    queries++;
    const note = (answered, rows = [], wait = askAgainMs) => {
      const key = `${companyId}|${number}`;
      if (!asked.has(key)) asked.set(key, new Map());
      for (const id of ids) {
        // Final only for a record that was not in the answer and is no longer being filed; without a date it may be new.
        const final = answered && id && !rows.some(r => r.id === id) && now - Date.parse(unnamed.get(id).at || '') >= FRESH_MS;
        asked.get(key).set(id, final ? Infinity : now + wait);
      }
    };
    let page;
    try {
      page = await adapter.sent({ invoiceNumber: number });
    } catch (error) {
      console.warn('peppol: a number was not looked up', error.code || error.name);
      // A refusal is asked again after a day: it may have had a passing reason.
      note(false, [], refusedForGood(error) ? DAY_MS : askAgainMs);
      // Sign-in, limits or the network: the others would fare the same, they are asked next time.
      if (!refusedForGood(error)) stopped = true;
      continue;
    }
    note(Boolean(page), page?.items);
    // No answer at all (the question is not supported right now): one try a run is enough.
    if (!page) { stopped = true; continue; }
    // A record known to carry another number is never taken for this one.
    const rows = page.items.filter(r => (!r.invoiceNumber || r.invoiceNumber === number) && (numberOf.get(r.id) ?? number) === number);
    found.set(number, rows);
    // Fewer rows than the list has: the provider looked the number up, so they carry it, whoever they went to;
    // rows of several receivers may be a loose match (2026/1 for 2026/10), then only the buyer's are believed.
    // As many as the list has may be the list itself again; a single one is believed when it went to the buyer.
    const looked = !page.next && page.items.length < listedCount;
    const oneReceiver = new Set(page.items.map(r => (r.receiverId ? digits(r.receiverId) : ''))).size === 1;
    const buyers = new Set((carriers.get(number) || []).flatMap(buyerIds));
    for (const r of rows) {
      const toBuyer = !r.receiverId || buyers.has(digits(r.receiverId));
      if (r.invoiceNumber !== number && !(looked && (toBuyer || oneReceiver)) && !(listedCount === 1 && toBuyer)) continue;
      known.set(`${companyId}|${r.id}`, number);
      numberOf.set(r.id, number);
      unnamed.delete(r.id);
    }
  }
  return { found, deferred };
}
