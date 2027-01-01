// @vitest-environment happy-dom
// Cancelled vouchers in the cash book: hidden by default; "Show cancelled"
// lists them in place, struck through and marked, without touching the
// receipts, expenses or balance, and is remembered; the CSV export
// carries them, marked, only while the screen shows them.
import { describe, it, expect, beforeEach, beforeAll, afterAll, vi } from 'vitest';
import { createStore, memoryAdapter } from '../../../store/index.js';
import { resetPrefsCache, getPrefs, setPref } from '../../../prefs.js';
import { localDate } from '@we-invoice/core';
import { createCashBook, createVoucher, cancelVoucher } from './operations.js';
import { renderCash } from './view.js';

async function setup() {
  const store = createStore({ adapter: memoryAdapter(), emitter: () => {} });
  await store.open();
  await store.createCompany({ name: 'Skusobna firma', series: [], vatMode: 'NONPAYER' });
  const book = await createCashBook(store, { name: 'Hlavna', openingBalance: '100' });
  const date = localDate();
  const add = (kind, amount, purpose) => createVoucher(store, { bookId: book.id, kind, date, amount, purpose });
  await add('CASH_IN', '50', 'Predaj');
  const cancelled = await add('CASH_OUT', '30', 'Chybne zadany');
  await add('CASH_OUT', '10', 'Znamky');
  await cancelVoucher(store, cancelled.id);
  return { store, book, cancelled };
}

const saved = [];
const ctx = { transport: { files: { saveAs: async (name, blob) => { saved.push({ name, text: await blob.text() }); } } } };

function render() {
  document.body.innerHTML = '';
  const root = document.createElement('main');
  document.body.append(root);
  renderCash(root, ctx);
  return root;
}

const rows = (root) => [...root.querySelectorAll('.data-table tbody tr.row')];
const toggle = (root) => root.querySelector('.cash-show-cancelled input');
const summary = (root) => root.querySelector('.cash-summary').textContent;
const button = (root, label) => [...root.querySelectorAll('.view-actions button')].find(b => b.textContent.includes(label));
const settle = () => new Promise(resolve => setTimeout(resolve, 20));

// The numbers of the vouchers carry the year.
beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-10-18T10:00:00+02:00') }); });
afterAll(() => vi.useRealTimers());

beforeEach(() => { document.body.innerHTML = ''; localStorage.clear(); resetPrefsCache(); setPref('density', 'comfortable'); saved.length = 0; });

describe('cancelled vouchers in the cash book', () => {
  it('lists them in place only with the toggle, struck through and marked, and keeps the totals', async () => {
    const { cancelled } = await setup();
    let root = render();
    expect(toggle(root).checked).toBe(false);
    expect(rows(root)).toHaveLength(2);
    expect(root.querySelector('.data-table').textContent).not.toContain(cancelled.number);
    const before = summary(root);
    const balance = root.querySelector('.cash-balance').textContent;
    expect(balance).toContain('140');

    toggle(root).checked = true;
    toggle(root).dispatchEvent(new Event('change'));
    expect(getPrefs().cashShowCancelled).toBe(true);
    expect(rows(root).map(r => r.textContent.match(/[PV]PD\d+/)[0])).toEqual(['PPD20260001', 'VPD20260001', 'VPD20260002']);
    const marked = rows(root)[1];
    expect(marked.querySelector('.status-badge').textContent).toBe('Cancelled');
    expect(marked.querySelectorAll('.cash-cancelled').length).toBeGreaterThan(3);
    expect(marked.textContent).toContain('30');
    expect(summary(root)).toBe(before);
    expect(root.querySelector('.cash-balance').textContent).toBe(balance);

    root = render();
    expect(toggle(root).checked).toBe(true);
    expect(rows(root)).toHaveLength(3);
  });

  it('exports the cancelled rows, marked, only while they are shown', async () => {
    const { cancelled } = await setup();
    let root = render();
    button(root, 'Export CSV').click();
    await settle();
    expect(saved[0].text).not.toContain(cancelled.number);
    setPref('cashShowCancelled', true);
    root = render();
    button(root, 'Export CSV').click();
    await settle();
    const line = saved[1].text.split('\r\n').find(l => l.includes(cancelled.number));
    expect(line).toContain('VPD (Cancelled)');
    expect(line.endsWith(';;;')).toBe(true);
    expect(saved[1].text.trim().split('\r\n').pop()).toBe(saved[0].text.trim().split('\r\n').pop());
  });
});
