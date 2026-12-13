// @vitest-environment happy-dom
// The "Invoice status" column of the sent e-invoices list: the same badge
// and the same rule as the sales invoice list, sorting, and a column set
// saved before the column existed.
import { describe, it, expect, beforeEach } from 'vitest';
import { outColumns, showDocStatusOnce } from './out.js';
import { outRows } from './rows.js';
import { sortRows } from '../../components/table.js';
import { visibleColumnIds, loadColumnChoice, saveColumnChoice } from '../../components/table-columns.js';
import { documentRow } from '../documents/rows.js';
import { resetPrefsCache } from '../../prefs.js';

const company = { vatMode: 'PAYER', address: { country: 'SK' }, dic: '2020000004' };
const buyer = { name: 'Beta a.s.', ico: '35000031', dic: '2020000026', address: { country: 'SK' } };
const line = { id: 'l', name: 'a', qty: '1', unitPrice: '100', vatCategory: 'S', vatRate: '23' };
const doc = (fields) => ({ id: fields.number, kind: 'INVOICE', status: 'ISSUED', currency: 'EUR', issueDate: '2027-01-10', taxDate: '2027-01-10', dueDate: '2027-02-10', buyer, lines: [line], payments: [], ...fields });
const today = '2027-01-20';
const column = () => outColumns().find(c => c.id === 'docStatus');

describe('invoice status column of the sent e-invoices', () => {
  const documents = [
    doc({ number: 'ISS' }),
    doc({ number: 'PAI', payments: [{ id: 'p', date: '2027-01-12', amount: '123.00', method: 'TRANSFER', source: 'MANUAL' }] }),
    doc({ number: 'OVE', dueDate: '2027-01-15' }),
    doc({ number: 'SNT', status: 'SENT' })
  ];
  const rows = outRows(documents, company, new Map(), today);
  const by = (n) => rows.find(r => r.number === n);

  it('is the column before the e-invoice status, visible by default', () => {
    const ids = outColumns().map(c => c.id);
    expect(ids.indexOf('docStatus')).toBe(ids.indexOf('status') - 1);
    expect(column().hidden).toBeFalsy();
    expect(visibleColumnIds(outColumns(), null)).toContain('docStatus');
  });

  it('takes the status from the invoice list rule', () => {
    for (const d of documents) expect(by(d.number).docStatus).toBe(documentRow(d, { company, today }).status);
    expect(by('ISS').docStatus).toBe('ISSUED');
    expect(by('PAI').docStatus).toBe('PAID');
    expect(by('OVE').docStatus).toBe('OVERDUE');
  });

  it('renders the badge of each status, a draft included', () => {
    const text = (status) => column().render({ docStatus: status }).textContent;
    for (const s of ['DRAFT', 'ISSUED', 'PAID', 'OVERDUE']) {
      const cell = column().render({ docStatus: s });
      expect(cell.textContent.length).toBeGreaterThan(0);
      expect(cell.className).toContain('badge');
    }
    expect(new Set(['DRAFT', 'ISSUED', 'PAID', 'OVERDUE'].map(text)).size).toBe(4);
  });

  it('sorts by the status', () => {
    const asc = sortRows(rows, column(), 'asc').map(r => r.docStatus);
    expect(asc).toEqual([...asc].sort((a, b) => a.localeCompare(b)));
    expect(sortRows(rows, column(), 'desc').map(r => r.docStatus)).toEqual([...asc].reverse());
  });
});

describe('a column set saved before the column existed', () => {
  beforeEach(() => { localStorage.clear(); resetPrefsCache(); });

  it('shows the new column once, before the e-invoice status, and keeps the choice after', () => {
    saveColumnChoice('efaktury-out', ['number', 'status', 'deadline']);
    showDocStatusOnce();
    expect(loadColumnChoice('efaktury-out')).toEqual(['number', 'docStatus', 'status', 'deadline']);
    expect(visibleColumnIds(outColumns(), loadColumnChoice('efaktury-out'))).toContain('docStatus');
    // the user hides it: it stays hidden
    saveColumnChoice('efaktury-out', ['number', 'status']);
    showDocStatusOnce();
    expect(loadColumnChoice('efaktury-out')).toEqual(['number', 'status']);
  });

  it('leaves alone a user without a saved set', () => {
    showDocStatusOnce();
    expect(loadColumnChoice('efaktury-out')).toBeNull();
  });
});
