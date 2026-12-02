// @vitest-environment happy-dom
// A scan of the receipt attached to a cash voucher: the new voucher dialog
// stores the file with the voucher through the attachments of documents,
// refuses a file over the limit before anything is saved, and the
// voucher's dialog opens what is attached.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createStore, memoryAdapter } from '../../../store/index.js';
import { resetPrefsCache } from '../../../prefs.js';
import { getFile } from '../../purchase/file-store.js';
import { createCashBook } from './operations.js';
import { openVoucherDialog, openVoucherActions } from './voucher-dialog.js';

async function setup() {
  const store = createStore({ adapter: memoryAdapter(), emitter: () => {} });
  await store.open();
  await store.createCompany({ name: 'Skusobna firma', series: [], vatMode: 'NONPAYER' });
  const book = await createCashBook(store, { name: 'Hlavna', openingBalance: '200' });
  return { store, book };
}

const modal = () => document.querySelector('.modal-content');
const field = (label) => [...modal().querySelectorAll('.field')].find(f => f.querySelector('label')?.textContent.startsWith(label));
const input = (label) => field(label).querySelector('input, select');
const type = (el, value) => { el.value = value; el.dispatchEvent(new Event('input')); el.dispatchEvent(new Event('change')); };
const choose = (el, files) => { Object.defineProperty(el, 'files', { value: files, configurable: true }); el.dispatchEvent(new Event('change')); };
const save = () => modal().querySelector('.modal-actions [data-primary]').click();
const settle = () => new Promise(resolve => setTimeout(resolve, 30));

function fill(kind = 'CASH_OUT') {
  type(input('Amount'), '12.40');
  type(input('Purpose'), 'Parkovanie');
  return kind;
}

beforeEach(() => { document.body.innerHTML = ''; localStorage.clear(); resetPrefsCache(); });

describe('a document attached to a cash voucher', () => {
  it('is stored with a new voucher and opened from its dialog', async () => {
    const { store, book } = await setup();
    openVoucherDialog({ book, kind: 'CASH_OUT' });
    fill();
    const scan = new File([new Uint8Array([37, 80, 68, 70, 45])], 'blocek.pdf', { type: 'application/pdf' });
    choose(input('Attach a document'), [scan]);
    save();
    await settle();
    const [voucher] = store.list('documents');
    expect(voucher.attachments).toEqual([expect.objectContaining({ name: 'blocek.pdf', mime: 'application/pdf', size: 5 })]);
    expect(Array.from((await getFile(voucher.attachments[0].id)).bytes)).toEqual([37, 80, 68, 70, 45]);

    const opened = vi.fn(() => ({}));
    vi.stubGlobal('open', opened);
    URL.createObjectURL = vi.fn(() => 'blob:scan');
    openVoucherActions(voucher.id);
    const button = modal().querySelector('.voucher-attachments .attachment-open');
    expect(button.textContent).toContain('blocek.pdf');
    expect(button.getAttribute('aria-label')).toBe('Open blocek.pdf');
    button.click();
    await settle();
    expect(opened).toHaveBeenCalledWith('blob:scan', '_blank');
    vi.unstubAllGlobals();
  });

  it('refuses a file over the limit before the voucher is saved', async () => {
    const { store, book } = await setup();
    openVoucherDialog({ book, kind: 'CASH_IN' });
    fill('CASH_IN');
    const huge = { name: 'velky.jpg', type: 'image/jpeg', size: 11 * 1024 * 1024, arrayBuffer: async () => new ArrayBuffer(0) };
    choose(input('Attach a document'), [huge]);
    save();
    await settle();
    expect(field('Attach a document').querySelector('.field-error').textContent).toBe('An attachment may have at most 10 MB.');
    expect(store.list('documents')).toHaveLength(0);
  });

  it('shows no attachment block for a voucher without one', async () => {
    const { store, book } = await setup();
    openVoucherDialog({ book, kind: 'CASH_IN' });
    fill('CASH_IN');
    save();
    await settle();
    const [voucher] = store.list('documents');
    expect(voucher.attachments || []).toEqual([]);
    openVoucherActions(voucher.id);
    expect(modal().querySelector('.voucher-attachments')).toBeNull();
  });
});
