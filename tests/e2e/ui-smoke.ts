/**
 * Walks the web app like a person: connect, open every step, change controls, switch the theme,
 * and saves screenshots. Run with the production server up on 8800:
 *   npx tsx tests/e2e/ui-smoke.ts <billing-project> [out-dir]
 * It takes over the canvas, so it must not run while someone uses the app.
 */
import { chromium, type Page } from 'playwright-core';
import { mkdirSync } from 'node:fs';

const base = `http://127.0.0.1:${process.env.PORT ?? 8800}`;
const project = process.argv[2];
const out = process.argv[3] ?? 'smoke-shots';
if (!project) throw new Error('Pass the billing project id.');
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.on('pageerror', (e) => console.log('page error:', e.message));
await page.addInitScript(() => localStorage.setItem('ransom-trail-theme', 'light'));

const idle = async (p: Page) => {
  await p.waitForTimeout(400);
  await p.waitForSelector('.canvas-busy', { state: 'detached', timeout: 120_000 });
  await p.waitForTimeout(2500);
};
const shot = async (name: string) => {
  await page.screenshot({ path: `${out}/${name}.png` });
  console.log('saved', name);
};

await page.goto(base);
await page.waitForTimeout(1500);
if (await page.locator('.connect').count()) {
  await page.waitForSelector('.project-list', { timeout: 30_000 });
  await shot('ui-connect');
  await page.locator(`.project input[value="${project}"]`).check();
  await page.getByRole('button', { name: 'Open the case' }).click();
}
await page.waitForSelector('.desk');
await page.waitForSelector('.canvas iframe.shown', { timeout: 60_000 });
await idle(page);

const step = async (n: number, name: string) => {
  await page.locator('.log button').nth(n - 1).click();
  await idle(page);
  await shot(`ui-${n}-${name}`);
};
// The server keeps the open step across page loads, so start from the first one.
await step(1, 'alert');
const press = async (label: string) => {
  await page.locator('.controls').getByRole('button', { name: label, exact: true }).click();
  await idle(page);
};

await page.locator('#c-fold').selectOption('folded');
await idle(page);
await shot('ui-1-alert-folded');
await step(2, 'payers');
await press('Merge by payer');
await shot('ui-2-payers-merged');
await step(3, 'cashout');
await step(4, 'trail');
await page.locator('#c-hops').selectOption('8');
await idle(page);
await shot('ui-4-trail-8');
await step(5, 'mixing');
await step(6, 'owners');
await press('Merge by owner');
await shot('ui-6-owners-merged');
await step(7, 'services');
await page.locator('#c-service').selectOption({ index: 2 });
await idle(page);
await shot('ui-7-services-3');
await step(8, 'casefile');
await page.locator('.log').scrollIntoViewIfNeeded();
await page.getByRole('button', { name: /Switch to the dark theme/ }).click();
await page.waitForTimeout(3000);
await shot('ui-8-casefile-dark');
await page.locator('.log button').nth(3).click();
await idle(page);
await shot('ui-4-trail-dark');
await page.getByRole('button', { name: /Switch to the light theme/ }).click();
await browser.close();
