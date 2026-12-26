// The receipt scanner with a camera made of a picture: the QR code held in
// the frame is read, the receipt comes from the mocked gateway into the
// Inbox with a PDF of its eKasa data, and the list under the camera says
// what became of it.
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { seed, company, json, live, offline } from './support/seed.js';

const file = (path) => readFileSync(new URL(`../fixtures/inbox/${path}`, import.meta.url));
const CODE = `data:image/png;base64,${file('qr/ekasa-online.png').toString('base64')}`;
const RECEIPT = JSON.parse(file('qr/ekasa-receipt.json').toString('utf8'));

// The camera shows an empty table until the test holds the receipt up.
async function fakeCamera(page) {
  await page.addInitScript((src) => {
    const canvas = document.createElement('canvas');
    canvas.width = 1920;
    canvas.height = 1080;
    const ctx = canvas.getContext('2d');
    const img = document.createElement('img');
    img.src = src;
    window.heldUp = false;
    setInterval(() => {
      ctx.fillStyle = '#8a7f70';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      if (!window.heldUp || !img.width) return;
      ctx.fillStyle = '#f7f5ef';
      ctx.fillRect(620, 40, 680, 1000);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(img, 744, 280, 432, 432);
    }, 60);
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true, value: { getUserMedia: async () => canvas.captureStream(15), enumerateDevices: async () => [] }
    });
  }, CODE);
}

test('a receipt held in the frame is read, listed and kept once with the PDF of eKasa', async ({ page }) => {
  test.setTimeout(90_000);
  await fakeCamera(page);
  await offline(page);
  const asked = [];
  await page.route('**/v1/ekasa/receipt', route => {
    if (route.request().method() === 'POST') asked.push(JSON.parse(route.request().postData()).receiptId);
    return json(route, RECEIPT);
  });
  await seed(page, { company: company() }, { hash: '#/inbox' });

  await page.locator('[data-action="scan-receipts"]').click();
  const view = page.locator('.scan-view');
  await expect(view.locator('.scan-aim-hint')).toHaveText('Namierte QR kód bločka do rámčeka');
  await expect(page.locator('.scan-list')).toBeHidden();
  // The frame is square and lies inside the picture.
  const [frame, box] = [await view.locator('.scan-aim').boundingBox(), await view.boundingBox()];
  expect(Math.abs(frame.width - frame.height)).toBeLessThan(1);
  expect(frame.x).toBeGreaterThanOrEqual(box.x);
  expect(frame.x + frame.width).toBeLessThanOrEqual(box.x + box.width);

  await page.evaluate(() => { window.heldUp = true; });
  const entry = page.locator('.scan-list li');
  await expect(entry).toHaveAttribute('data-state', 'read', { timeout: 60_000 });
  await expect(entry).toContainText('Čerpacia stanica Slnovrat s.r.o.');
  const width = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  expect(width[0]).toBeLessThanOrEqual(width[1]);

  // Taken away and shown again: known, not read a second time.
  await page.evaluate(() => { window.heldUp = false; });
  await page.waitForTimeout(3500);
  await page.evaluate(() => { window.heldUp = true; });
  await expect(view).toHaveClass(/is-known/, { timeout: 20_000 });
  await expect(entry).toHaveCount(1);
  expect(asked).toEqual([RECEIPT.receiptId]);
  const receipts = (await live(page, 'documents')).filter(d => d.kind === 'EXPENSE_RECEIPT');
  expect(receipts).toHaveLength(1);
  // The PDF of eKasa is kept, not the frame of the video, and the preview draws it.
  expect(receipts[0].attachments).toHaveLength(1);
  expect(receipts[0].attachments[0]).toMatchObject({ mime: 'application/pdf', name: expect.stringMatching(/^Blocek_14\.10\.2026_.*\.pdf$/) });
  await page.locator('.modal-actions .btn-primary').click();
  await page.goto(`./#/inbox/${receipts[0].id}`);
  await expect(page.locator('.preview-canvas')).toHaveCount(1, { timeout: 20_000 });
});
