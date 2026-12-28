import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { buildSite } from '@bijux/ui-core';

let process_: ChildProcessWithoutNullStreams;
let url: string;

test.beforeAll(async () => {
  await mkdir('artifacts/browser/fixtures', { recursive: true });
  const project = await mkdtemp(resolve('artifacts/browser/fixtures/preview-'));
  await mkdir(resolve(project, 'docs'));
  const legacy = 'site_name: Documentation\ndocs_dir: docs\nsite_url: https://example.invalid/preview/\nrepo_url: https://github.com/bijux/example\nrepo_name: Source repo\nedit_uri: edit/main/docs/\nnav:\n  - Read:\n      - Read Guide: guide.md#details\n      - Read Home: index.md\n      - Read Ålder: guide.md#ålder-evidence-1\nplugins:\n  - redirects:\n      redirect_maps:\n        old.md: guide.md#details\n        old-home.md: index.md\n        old-unicode.md: guide.md#中文标题\n';
  await writeFile(resolve(project, 'mkdocs.yml'), legacy);
  const sha = createHash('sha256').update(legacy).digest('hex');
  await writeFile(resolve(project, 'bijux.toml'), `[docs]\nbase_path = "/preview/"\nnavigation = [{ label = "Read", children = [{ label = "Read Guide", page = "guide.md#details" }, { label = "Read Home", page = "index.md" }, { label = "Read Ålder", page = "guide.md#%C3%A5lder-evidence-1" }] }]\nredirects = [{ from = "old.md", to = "guide.md#details" }, { from = "old-home.md", to = "index.md" }, { from = "old-unicode.md", to = "guide.md#%E4%B8%AD%E6%96%87%E6%A0%87%E9%A2%98" }]\n[docs.identity]\nsite_url = "https://example.invalid/preview/"\nrepository_url = "https://github.com/bijux/example"\nrepository_name = "Source repo"\nedit_path = "edit/main/docs/"\n[docs.legacy]\nmode = "native"\nsources = [{ path = "mkdocs.yml", sha256 = "${sha}" }]\n`);
  await writeFile(resolve(project, 'docs/index.md'), '# Preview home\n\n[Guide](guide.md)\n');
  await writeFile(resolve(project, 'docs/guide.md'), '# Preview guide\n\n## Details\n\n## Ålder evidence\n\n## 中文标题\n\n## Ålder evidence\n\n[Home](index.md)\n\n```bash\nprintf "hello\\n"\n```\n');
  await buildSite(project, 'artifacts/site');
  process_ = spawn(process.execPath, ['packages/cli/dist/index.js', 'preview', '--project', project, '--site', 'artifacts/site']);
  let errors = '';
  process_.stderr.setEncoding('utf8');
  process_.stderr.on('data', (data: string) => { errors += data; });
  url = await new Promise<string>((done, fail) => {
    const timer = setTimeout(() => fail(new Error('preview did not start')), 15_000);
    let output = '';
    process_.stdout.setEncoding('utf8');
    process_.stdout.on('data', (data: string) => {
      output += data;
      const match = /^Preview (http:\/\/127\.0\.0\.1:\d+\/preview\/)\n/.exec(output);
      if (match?.[1]) { clearTimeout(timer); done(match[1]); }
    });
    process_.once('error', (error) => { clearTimeout(timer); fail(error); });
    process_.once('exit', () => { clearTimeout(timer); fail(new Error(`preview exited: ${errors}`)); });
  });
});

test.afterAll(async () => {
  if (process_ && process_.exitCode === null && process_.signalCode === null) {
    process_.kill('SIGTERM');
    await once(process_, 'exit');
  }
});

test('preview serves navigable pages at the configured subpath', async ({ page }) => {
  await page.goto(url);
  await expect(page).toHaveTitle('Preview home');
  await page.locator('main').getByRole('link', { name: 'Guide', exact: true }).click();
  await expect(page).toHaveURL(/\/preview\/guide\/$/);
  await expect(page.getByRole('heading', { name: 'Preview guide' })).toBeVisible();
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', 'https://example.invalid/preview/guide/');
  await expect(page.getByRole('link', { name: 'Edit this page' })).toHaveAttribute('href', 'https://github.com/bijux/example/edit/main/docs/guide.md');
});

test('preview serves the code-copy runtime at a nested route', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: async (text: string) => { (window as Window & { copied?: string }).copied = text; },
    } });
  });
  await page.goto(`${url}guide/`);
  await page.getByRole('button', { name: 'Copy code block 1' }).click();
  await expect.poll(() => page.evaluate(() => (window as Window & { copied?: string }).copied)).toBe('printf "hello\\n"\n');
  await expect(page.getByRole('status')).toContainText('Code copied.');
});

test('configured navigation works at a narrow viewport with keyboard focus', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(url);
  const navigation = page.getByRole('navigation', { name: 'Documentation' });
  await expect(navigation.getByText('Read', { exact: true })).toBeVisible();
  const link = navigation.getByRole('link', { name: 'Read Guide' });
  await link.focus();
  await expect(link).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/preview\/guide\/#details$/);
  await expect(page.getByRole('heading', { name: 'Details' })).toBeVisible();
  await page.getByRole('navigation', { name: 'Documentation' }).getByRole('link', { name: 'Read Home' }).click();
  await expect(page).toHaveURL(/\/preview\/$/);
  const dimensions = await page.evaluate(() => ({ viewport: document.documentElement.clientWidth, page: document.documentElement.scrollWidth }));
  expect(dimensions.page).toBeLessThanOrEqual(dimensions.viewport);
});

test('internal redirects work at a subpath without JavaScript', async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  try {
    const page = await context.newPage();
    await page.goto(`${url}old/`);
    await expect(page).toHaveURL(/\/preview\/guide\/#details$/);
    await expect(page.getByRole('heading', { name: 'Details' })).toBeVisible();
  } finally {
    await context.close();
  }
});

test('Unicode headings retain browser navigation, search, history and redirect destinations', async ({ page, browser }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(url);
  const link = page.getByRole('navigation', { name: 'Documentation' }).getByRole('link', { name: 'Read Ålder' });
  await link.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/guide\/#%C3%A5lder-evidence-1$/);
  await expect(page.locator('[id="ålder-evidence-1"]')).toBeVisible();
  await page.reload();
  await expect(page.locator('[id="ålder-evidence-1"]')).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(url);
  await page.goForward();
  await expect(page).toHaveURL(/\/guide\/#%C3%A5lder-evidence-1$/);
  await page.goto(`${url}search.html`);
  await page.getByRole('searchbox', { name: 'Search the site' }).fill('中文标题');
  await page.getByRole('link', { name: 'Preview guide — 中文标题' }).click();
  await expect(page).toHaveURL(/\/guide\/#%E4%B8%AD%E6%96%87%E6%A0%87%E9%A2%98$/);
  await expect(page.locator('[id="中文标题"]')).toBeVisible();
  const context = await browser.newContext({ javaScriptEnabled: false });
  try {
    const fallback = await context.newPage();
    await fallback.goto(`${url}old-unicode/`);
    await expect(fallback).toHaveURL(/\/guide\/#%E4%B8%AD%E6%96%87%E6%A0%87%E9%A2%98$/);
    await expect(fallback.locator('[id="中文标题"]')).toBeVisible();
  } finally {
    await context.close();
  }
});

test('redirects preserve bounded highlights and incoming fragments when scripts are enabled', async ({ page }) => {
  await page.goto(`${url}old-home/?h=needle&ignored=value#kept`);
  await expect(page).toHaveURL(/\/preview\/\?h=needle#kept$/);
  await page.goto(`${url}old/?h=needle#replaced`);
  await expect(page).toHaveURL(/\/preview\/guide\/\?h=needle#details$/);
  await page.goto(`${url}old-home/?h=${'x'.repeat(4097)}#kept`);
  await expect(page).toHaveURL(/\/preview\/#kept$/);
});
