import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { appendFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { languageConsumer } from '../fixtures/document-language.js';

async function preview(project: string, diagnostic: boolean, use: (address: string) => Promise<void>): Promise<void> {
  const args = diagnostic ? ['--diagnostic', '--project', project, '--source', 'docs'] : ['--project', project, '--site', 'artifacts/site'];
  const child = spawn(process.execPath, ['packages/cli/dist/index.js', 'preview', ...args]);
  try {
    const address = await new Promise<string>((done, fail) => {
      const timer = setTimeout(() => fail(new Error('preview did not start')), 15_000);
      let output = '';
      let errors = '';
      child.stderr.on('data', (data: Buffer) => { errors += data.toString(); });
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (data: string) => {
        output += data;
        const match = /^(?:Diagnostic preview|Preview) (http:\/\/127\.0\.0\.1:\d+\/[^\s]*)\n/.exec(output);
        if (match?.[1]) { clearTimeout(timer); done(match[1]); }
      });
      child.once('error', (error) => { clearTimeout(timer); fail(error); });
      child.once('exit', () => { clearTimeout(timer); fail(new Error(`preview exited: ${errors}`)); });
    });
    await use(address);
  } finally {
    if (child.pid && child.exitCode === null && child.signalCode === null) { child.kill('SIGTERM'); await once(child, 'exit'); }
  }
}

const effective = (page: Page, selector: string) => page.locator(selector).evaluate((element) => element.closest('[lang]')?.getAttribute('lang'));

function build(project: string): void {
  const result = spawnSync(process.execPath, ['packages/cli/dist/index.js', 'build', '--project', project,
    '--output', 'artifacts/site'], { encoding: 'utf8' });
  expect(result.status, result.stderr).toBe(0);
}

test('declared site, article and inline languages stay separate from generated English interface text', async ({ page }) => {
  const project = await languageConsumer();
  build(project);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => { throw new Error('denied'); } } });
  });
  await preview(project, false, async (address) => {
    await page.goto(address);
    await expect(page.locator('html')).toHaveAttribute('lang', 'sv');
    expect(await effective(page, 'main')).toBe('sv');
    expect(await effective(page, 'h2 span')).toBe('zh');
    expect(await effective(page, '.site-nav')).toBe('en');
    expect(await effective(page, '.site-tree > ul')).toBe('sv');
    const copy = page.getByRole('button', { name: 'Copy code block 1' });
    await expect(copy).toHaveAttribute('lang', 'en');
    await copy.click();
    await expect(page.locator('.code-copy-status')).toContainText('Copy unavailable');
    expect(await effective(page, '.code-copy-status')).toBe('en');
    await page.goto(address+'english/');
    await expect(page.locator('html')).toHaveAttribute('lang', 'sv');
    expect(await effective(page, 'main')).toBe('en');
    expect(await effective(page, 'title')).toBe('en');
    await page.goto(address+'site-index.html');
    expect(await effective(page, 'main')).toBe('en');
    expect(await page.locator('main').getByRole('link', { name: 'Svensk sida', exact: true }).evaluate((element) => element.closest('[lang]')?.getAttribute('lang'))).toBe('sv');
    expect(await page.locator('main').getByRole('link', { name: 'English article', exact: true }).evaluate((element) => element.closest('[lang]')?.getAttribute('lang'))).toBe('en');
    await page.goto(address+'search.html');
    expect(await effective(page, 'main')).toBe('en');
    await page.locator('#site-search-query').fill('Svenskt');
    await expect(page.locator('#site-search-results li')).toHaveCount(1);
    expect(await effective(page, '#site-search-results li')).toBe('sv');
    expect(await effective(page, '#site-search-status')).toBe('en');
    await page.locator('#site-search-query').fill('English');
    await expect(page.locator('#site-search-results li')).toHaveCount(1);
    expect(await effective(page, '#site-search-results li')).toBe('en');
    const response = await page.request.get(address+'old/');
    expect(response.ok()).toBe(true);
    // Parsing the actual response in an inert document preserves fallback metadata without navigating.
    const fallback = await page.evaluate((html) => {
      const document = new DOMParser().parseFromString(html, 'text/html');
      return { language: document.documentElement.lang,
        content: document.querySelector('main')?.closest('[lang]')?.getAttribute('lang'),
        link: document.querySelector('a')?.closest('[lang]')?.getAttribute('lang') };
    }, await response.text());
    expect(fallback).toEqual({ language: 'sv', content: 'en', link: 'en' });
  });
});

test('diagnostic content and fallback controls retain their declared languages', async ({ page }) => {
  const project = await languageConsumer();
  await appendFile(resolve(project, 'docs/index.md'), '\n[Saknad](missing.md)\n\n![Bild](missing.png)\n');
  await preview(project, true, async (address) => {
    await page.goto(address+'pages/');
    await expect(page.getByRole('status')).toContainText('incomplete and not publishable');
    expect(await effective(page, 'aside[role="status"]')).toBe('en');
    expect(await effective(page, 'main')).toBe('sv');
    expect(await effective(page, 'h2 span')).toBe('zh');
    expect(await page.getByText('Saknad', { exact: true }).evaluate((element) => element.closest('[lang]')?.getAttribute('lang'))).toBe('sv');
    await expect(page.locator('span[title="Not included in this diagnostic preview"]')).toHaveCount(2);
    for (const tooltip of await page.locator('span[title="Not included in this diagnostic preview"]').all()) await expect(tooltip).toHaveAttribute('lang', 'en');
    await expect(page.getByRole('img', { name: 'Bild' })).toHaveAttribute('lang', 'sv');
    await page.goto(address+'pages/english/');
    expect(await effective(page, 'main')).toBe('en');
    await page.goto(address);
    expect(await effective(page, 'main')).toBe('en');
  });
});

test('ordinary consumers without declarations keep the English default', async ({ page }) => {
  const project = await languageConsumer(null);
  await writeFile(resolve(project, 'package.json'), '{}\n');
  await writeFile(resolve(project, 'docs/index.md'), '# English default\n');
  await writeFile(resolve(project, 'docs/english.md'), '# Another English page\n');
  build(project);
  await preview(project, false, async (address) => {
    await page.goto(address);
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    expect(await effective(page, 'main')).toBe('en');
    expect(await effective(page, '.site-nav')).toBe('en');
  });
});
