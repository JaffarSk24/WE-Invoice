// Applying a confirmed import plan: the new records are added in one write
// and every numbering series continues after the highest imported number.
import { applyImportPlan, continueSeries } from './core-bridge.js';
import { replaceCompanyData, withAudit } from './store-bulk.js';

// `more` (optional) changes the new data root before it is written, so what an import adds and what it changes land in one write.
// `newId` (optional) names a new record from its draft; random ids otherwise.
export async function applyImport(store, plan, now = new Date().toISOString(), more = null, newId = undefined) {
  const first = applyImportPlan(store.data, plan, { now, newId });
  const { added } = first;
  const data = more ? more(first.data) : first.data;
  const company = data.company || {};
  const { series, changed } = continueSeries(company.series, plan.documents.map(p => p.draft));
  const next = changed ? { ...data, company: { ...company, series, updatedAt: now } } : data;
  await replaceCompanyData(store, withAudit(store.data, next, { now, reason: 'import' }));
  return { added, seriesChanged: changed };
}
