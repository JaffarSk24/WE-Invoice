// Checks that run before a document gets its number: the Issue button of
// the editor, a recurring invoice issued by itself and a quick sale. A
// module whose numbers are also given by another system registers one, so
// that what was issued there is in the books before the next number is
// chosen and no number is used twice. A check may also name numbers the
// other system gave that are not in the books ({taken: [...]}); they count
// as taken. A check that throws stops the issue and nothing is stored; the
// error says why.
const checks = new Set();

/**
 * @param {(store: object, info: {kind: string|null}) => Promise<void|{taken?: string[]}>} check
 * @returns {() => void} removes the check again
 */
export function onBeforeIssue(check) {
  checks.add(check);
  return () => { checks.delete(check); };
}

/**
 * Runs the checks one after the other for a document of `kind` about to be
 * issued and returns the numbers they name as taken. They may take a while: when another company was opened meanwhile,
 * the issue stops (ISSUE_COMPANY_CHANGED), so the document is never numbered
 * and stored in the books of the company opened since.
 */
export async function beforeIssue(store, { kind = null } = {}) {
  const taken = [];
  if (!checks.size) return taken;
  const before = store.company();
  for (const check of [...checks]) {
    const answer = await check(store, { kind });
    if (answer && Array.isArray(answer.taken)) taken.push(...answer.taken);
  }
  const after = store.company();
  if (before && (!after || after.id !== before.id)) {
    throw Object.assign(new Error('another company was opened while the document was being checked'), { code: 'ISSUE_COMPANY_CHANGED' });
  }
  return taken;
}
