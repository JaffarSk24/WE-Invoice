import { add, sub, round, sum } from '../money/index.js';
import { isSelfAssessed } from './treatment.js';

/** Output VAT, deductible VAT and the bases of the records. */
export function recordTotals(entries) {
  const of = (list, field) => round(sum(list.map(e => e[field])), 2);
  const out = entries.filter(e => e.direction === 'OUT');
  const selfAssessed = entries.filter(e => isSelfAssessed(e.treatment, e.direction));
  const outputVat = round(add(of(out.filter(e => e.treatment === 'DOMESTIC'), 'vat'), of(selfAssessed, 'vat')), 2);
  const deductibleVat = of(entries.filter(e => e.direction === 'IN'), 'deductible');
  return {
    outputVat,
    deductibleVat,
    balance: round(sub(outputVat, deductibleVat), 2),
    outBase: of(out, 'base'),
    inBase: of(entries.filter(e => e.direction === 'IN'), 'base'),
    count: new Set(entries.map(e => e.docId)).size
  };
}
