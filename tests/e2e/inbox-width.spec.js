// The Inbox with a receipt waiting for eKasa: the total stays inside a narrow desktop window.
import { test, expect } from '@playwright/test';
import { seed, company, offline, NOW } from './support/seed.js';

const receipt = (id, name, over) => ({
  id, createdAt: NOW, updatedAt: NOW, kind: 'EXPENSE_RECEIPT', status: 'TO_PROCESS', currency: 'EUR', issueDate: '2026-10-10',
  number: 'O-0123456789ABCDEF0123456789ABCDEF', seller: { name }, buyer: {}, lines: [], payments: [],
  totals: { net: '1000.00', vat: '230.00', gross: '1230.00', payable: '1230.00', vatBreakdown: [] }, ...over
});

test('the total of a waiting receipt stays inside a narrow window', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'phones show the list as cards');
  await offline(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed(page, {
    company: company(),
    documents: [
      receipt('w1', 'Vymyslený obchod SR s. r. o.', { inbox: { confidence: 0.8, needsConfirmation: true, ekasaLookup: { state: 'PENDING' } } }),
      receipt('w2', 'Vymyslená pumpa, s.r.o.', { inbox: { confidence: 0.8, needsConfirmation: true } })
    ]
  }, { hash: '#/inbox' });
  const table = page.locator('main table');
  await expect(table.locator('.conf-chip[data-marker="ekasaPending"]')).toBeVisible();
  await expect(table.locator('.number-long').first()).toHaveAttribute('title', 'O-0123456789ABCDEF0123456789ABCDEF');
  expect(await table.evaluate(el => el.parentElement.scrollWidth - el.parentElement.clientWidth)).toBeLessThanOrEqual(0);
});
