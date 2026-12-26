// A slip of a pump without a readable eKasa code: the fuel is found in the text of the scan, so the car rule holds for it too.
// Invented seller and amounts.
import { describe, it, expect } from 'vitest';
import { extractInvoiceFields } from './text-fields.js';
import { draftFromRecognition } from './draft.js';
import { withCarUse, carUseAsk } from '../../tax/car-use.js';

const company = (over = {}) => ({ name: 'Skúška s.r.o.', ico: '12345679', dic: '2020000001', icDph: 'SK2020000001', vatMode: 'PAYER', bankAccounts: [], ...over });
const slip = (row) => `ZJEDNODUSENY DANOVY DOKLAD
Dodavatel:
Vymyslena pumpa, s.r.o.
ICO: 36123455 DIC: 2020123402
IC DPH: SK2020123402
19.03.2026 18:08:34
Platba: Bankova karta
${row}
Mnozstvo: 20,00 L
Sadzba DPH: 23 %
Zaklad DPH: 32,52 EUR
DPH celkom: 7,48 EUR
Celkom s DPH: 40,00 EUR`;
const draft = (text, c = company(), ctx = {}) => ({ id: 'd1', ...draftFromRecognition(extractInvoiceFields(text, { company: c, source: 'ocr' }), { company: c, today: '2026-03-20', lineName: 'Nákup', ...ctx }) });

describe('a scan of a fuel slip without a code', () => {
  it('is a receipt of fuel that asks for the car, and follows the setting of the company', () => {
    for (const row of ['NATURAL 95 ST(6)', 'DIESEL ST(3)', 'Natural Ultra 95 +']) {
      const doc = draft(slip(row));
      expect(doc, row).toMatchObject({ kind: 'EXPENSE_RECEIPT', expenseCategory: 'FUEL' });
      expect(carUseAsk(doc, company()), row).toBeTruthy();
      const shared = company({ carUse: { kind: 'SHARED', costShare: '50' } });
      expect(withCarUse(draft(slip(row), shared), shared).lines[0].vatDeduction, row).toMatchObject({ businessShare: '50' });
    }
  });

  it('is told by the fuel also when the seller sold something else before', () => {
    expect(draft(slip('NATURAL 95'), company(), { template: { category: 'OFFICE' } }).expenseCategory).toBe('FUEL');
  });

  it('is no fuel when the text only speaks of other goods', () => {
    const doc = draft(slip('Jogurt natural 95 g'), company(), { template: { category: 'OFFICE' } });
    expect(doc.expenseCategory).toBe('OFFICE');
    expect(carUseAsk(doc, company())).toBeFalsy();
  });
});
