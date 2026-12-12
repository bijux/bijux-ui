import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test } from '@playwright/test';
import { buildSite, checkSite } from '@bijux/ui-core';

let pageUrl: string;

test.beforeAll(async () => {
  await mkdir('artifacts/browser/fixtures', { recursive: true });
  const project = await mkdtemp(resolve('artifacts/browser/fixtures/site-'));
  await mkdir(resolve(project, 'docs'));
  await writeFile(resolve(project, 'docs/index.md'), '# Example\n\n[Jump](#details)\n\n## Details\n\n```\n' + 'x'.repeat(200) + '\n```\n');
  await buildSite(project, 'artifacts/site');
  await checkSite(project, 'artifacts/site');
  pageUrl = pathToFileURL(resolve(project, 'artifacts/site/index.html')).href;
});

test('keyboard users can skip to the main content', async ({ page }, testInfo) => {
  await page.goto(pageUrl);
  await page.keyboard.press('Tab');
  const skip = page.getByRole('link', { name: 'Skip to content' });
  if (testInfo.project.name === 'webkit' && process.platform === 'darwin'
      && !(await skip.evaluate((element) => element === document.activeElement))) {
    await page.keyboard.press('Alt+Tab');
  }
  await expect(skip).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('main')).toBeFocused();
  await expect(page.getByRole('heading', { name: 'Example' })).toBeVisible();
});

test('narrow layouts keep long code inside the viewport', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(pageUrl);
  const dimensions = await page.evaluate(() => ({ viewport: document.documentElement.clientWidth, page: document.documentElement.scrollWidth }));
  expect(dimensions.page).toBeLessThanOrEqual(dimensions.viewport);
  await expect(page.getByRole('link', { name: 'Jump' })).toHaveAttribute('href', '#details');
});
