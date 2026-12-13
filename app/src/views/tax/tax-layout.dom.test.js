// @vitest-environment happy-dom
// Layout details of the tax screens: dates, numbers and VAT ids keep to one
// line in the tables, and the header icons (period arrows, the disclaimer)
// are drawn as SVG, not left as empty placeholders.
import { describe, it, expect } from 'vitest';
import { simpleTable, periodBar, disclaimer, problemList } from './parts.js';
import { translations, currentLang } from '../../i18n/index.js';
import { formatDate } from '../../components/dates.js';
import { refreshIcons } from '../../ui/icons.js';

describe('tax tables', () => {
  it('marks number and nowrap columns', () => {
    const wrap = simpleTable([
      { label: 'Date', value: r => r.date, nowrap: true },
      { label: 'Name', value: r => r.name },
      { label: 'Amount', value: r => r.amount, num: true }
    ], [{ date: '2. 9. 2026', name: 'Alfa', amount: '10,00 €' }]);
    const cells = wrap.querySelectorAll('tbody td');
    expect(cells[0].className).toBe('nowrap');
    expect(cells[1].className).toBe('');
    expect(cells[2].className).toBe('num');
    expect(wrap.querySelectorAll('thead th')[0].className).toBe('nowrap');
  });
});

describe('tax header', () => {
  it('draws the period arrows and the disclaimer icon once refreshed', () => {
    const root = document.createElement('div');
    root.append(disclaimer(), periodBar('2026-09', () => {}));
    document.body.append(root);
    refreshIcons(root);
    expect(root.querySelectorAll('i[data-lucide]')).toHaveLength(0);
    expect(root.querySelectorAll('.tax-period svg')).toHaveLength(2);
  });
});

describe('tax problems', () => {
  it('shows a day in the parameters of a problem as a date, not as ISO', () => {
    const dict = translations[currentLang()];
    dict['tax.problem.TEST_DAY'] = 'Doklad {number} z {date}';
    try {
      const list = problemList([{ code: 'TEST_DAY', severity: 'warning', number: 'F1', params: { date: '2026-09-02', note: 'x' } }]);
      const text = list.querySelector('.tax-problem-text').textContent;
      expect(text).not.toContain('2026-09-02');
      expect(text).toBe(`Doklad F1 z ${formatDate('2026-09-02')}`);
    } finally {
      delete dict['tax.problem.TEST_DAY'];
    }
  });
});
