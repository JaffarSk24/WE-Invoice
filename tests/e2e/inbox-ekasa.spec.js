// A receipt with the QR code of an online eKasa receipt (test plan
// § 11.3, scenario 14): the Inbox reads the receipt id from the QR code,
// asks the gateway (mocked) for the data of the Financial Administration,
// and the fields come from eKasa; confirmed, it is an expense receipt.
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { seed, company, contact, invoice, json, live, offline } from './support/seed.js';

const PDF = fileURLToPath(new URL('../fixtures/inbox/pdf/sk-receipt-ekasa.pdf', import.meta.url));
const OWN_PDF = fileURLToPath(new URL('../fixtures/inbox/pdf/sk-receipt-own-vrp2.pdf', import.meta.url));
const RECEIPT = JSON.parse(readFileSync(new URL('../fixtures/inbox/qr/ekasa-receipt.json', import.meta.url), 'utf8'));

test('an eKasa QR code fills the receipt from the eKasa data', async ({ page }) => {
  test.setTimeout(90_000);
  await page.clock.setFixedTime(new Date('2026-10-18T10:00:00+02:00'));
  await offline(page);
  const asked = [];
  await page.route('**/v1/ekasa/receipt', route => {
    if (route.request().method() === 'POST') asked.push(JSON.parse(route.request().postData()).receiptId);
    return json(route, RECEIPT);
  });
  await seed(page, { company: company() }, { hash: '#/inbox' });

  await page.locator('.inbox-drop input[type="file"][multiple]').setInputFiles(PDF);
  await expect(page).toHaveURL(/#\/inbox\/[^/]+$/, { timeout: 30_000 });
  expect(asked).toEqual([RECEIPT.receiptId]);
  await expect(page.locator('select[data-field="kind"]')).toHaveValue('EXPENSE_RECEIPT');
  await expect(page.locator('input[data-field="ico"]')).toHaveValue('36987123');
  // The coffee is a drink: left out until ticked, and ticking it brings the amounts of the form up.
  await expect(page.locator('input[data-field="total"]')).toHaveValue('79,83');
  await page.locator('[data-item-check]').nth(2).check();
  await expect(page.locator('input[data-field="total"]')).toHaveValue('81,93');
  await expect(page.locator('.field[data-field="total"] .field-source')).toHaveText('Z eKasy');

  // A long receipt id in the title wraps instead of widening the page.
  const width = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  expect(width[0]).toBeLessThanOrEqual(width[1]);
  await page.locator('select[data-field="paymentMethod"]').selectOption('CARD');
  // The receipt has fuel on it: nothing is saved until the car is chosen.
  const car = page.locator('[data-block="car"]');
  await page.locator('[data-action="save"]').click();
  await expect(page.getByText('Najprv vyberte v časti Vozidlo')).toBeVisible();
  await expect(page).toHaveURL(/#\/inbox\/[^/]+$/);
  await car.locator('input[value="SHARED"]').check();
  await car.locator('[data-action="apply-car"]').click();
  await expect(car.locator('[data-car="ask"]')).toBeHidden();
  await page.locator('[data-action="save"]').click();
  await expect(page).toHaveURL(/#\/expenses$/);
  const receipt = (await live(page, 'documents')).find(d => d.kind === 'EXPENSE_RECEIPT');
  expect(receipt).toMatchObject({ number: RECEIPT.receiptId });
  expect(receipt.totals.payable).toBe('81.93');
  // Fuel and the car wash take half of the VAT, the coffee has nothing to do with the car.
  expect(receipt.lines.map(l => [l.name, l.vatDeduction?.businessShare ?? null])).toEqual([['Natural 95', '50'], ['Umývanie Štandard', '50'], ['Káva', null]]);
});

test('a receipt of the company for its own invoice is its payment, not an expense, while eKasa is down', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-10-18T10:00:00+02:00'));
  await offline(page);
  await page.route('**/v1/ekasa/receipt', route => route.fulfill({ status: 503, body: '{}' }));
  const doc = invoice({ paymentMethod: 'CASH' });
  await seed(page, { company: company(), contacts: [contact()], documents: [doc] }, { hash: '#/inbox' });

  await page.locator('.inbox-drop input[type="file"][multiple]').setInputFiles(OWN_PDF);
  await expect(page.locator('.modal-content')).toContainText('doklad eKasa vašej firmy za úhradu faktúry FA20260001, suma 615,00 €', { timeout: 30_000 });
  await page.getByRole('button', { name: 'Zapísať úhradu', exact: true }).click();
  await expect(page.locator('.toast')).toContainText('Úhrada 615,00 € je zapísaná k faktúre FA20260001');

  const documents = await live(page, 'documents');
  const saved = documents.find(d => d.id === doc.id);
  expect(saved.status).toBe('PAID');
  expect(saved.payments).toEqual([expect.objectContaining({ amount: '615.00', method: 'CASH', date: '2026-10-17', ekasaReceiptId: 'V-0123456789ABCDEF0123456789ABCDEF' })]);
  expect(saved.attachments.map(a => a.name)).toEqual(['sk-receipt-own-vrp2.pdf']);
  expect(documents.map(d => d.kind).sort()).toEqual(['CASH_IN', 'INVOICE']);
});
