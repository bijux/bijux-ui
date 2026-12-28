import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';

let process_: ChildProcessWithoutNullStreams;
let url: string;

test.beforeAll(async () => {
  await mkdir('artifacts/browser/fixtures', { recursive: true });
  const project = await mkdtemp(resolve('artifacts/browser/fixtures/diagnostic-'));
  await mkdir(resolve(project, 'docs'));
  await writeFile(resolve(project, 'mkdocs.yml'), 'nav:\n  - Reading:\n      - Home: index.md\n      - Guide: guide.md\n      - Missing: missing.md\n');
  await writeFile(resolve(project, 'docs/index.md'), '# Available\n\nReadable content. [Guide](guide.md) [Diagram](diagram.md) [Unavailable](missing.md) ![Pixel](pixel.png)\n');
  await writeFile(resolve(project, 'docs/guide.md'), '# Guide\n\n[Home](index.md)\n');
  await writeFile(resolve(project, 'docs/diagram.md'), '# Diagram\n\n| One | Two | Three | Four | Five | Six |\n| --- | --- | --- | --- | --- | --- |\n| Supercalifragilisticexpialidocious | Supercalifragilisticexpialidocious | Supercalifragilisticexpialidocious | Supercalifragilisticexpialidocious | Supercalifragilisticexpialidocious | Supercalifragilisticexpialidocious |\n\n```mermaid\nsequenceDiagram\n  participant A\n```\n');
  await writeFile(resolve(project, 'docs/pixel.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64'));
  await writeFile(resolve(project, 'docs/missing.md'), '!!! note {unsafe}\n    Unsupported\n');
  process_ = spawn(process.execPath, ['packages/cli/dist/index.js', 'preview', '--diagnostic', '--project', project, '--source', 'docs']);
  let errors = '';
  process_.stderr.setEncoding('utf8');
  process_.stderr.on('data', (data: string) => { errors += data; });
  url = await new Promise<string>((done, fail) => {
    const timer = setTimeout(() => fail(new Error('diagnostic preview did not start')), 15_000);
    let output = '';
    process_.stdout.setEncoding('utf8');
    process_.stdout.on('data', (data: string) => {
      output += data;
      const match = /^Diagnostic preview (http:\/\/127\.0\.0\.1:\d+\/)\n/.exec(output);
      if (match?.[1]) { clearTimeout(timer); done(match[1]); }
    });
    process_.once('error', (error) => { clearTimeout(timer); fail(error); });
    process_.once('exit', () => { clearTimeout(timer); fail(new Error(`diagnostic preview exited: ${errors}`)); });
  });
});

test('observed navigation is usable by keyboard and leaves omitted pages disabled', async ({ page }) => {
  await page.goto(`${url}pages/`);
  const navigation = page.getByRole('navigation', { name: 'Observed documentation navigation' });
  const summary = navigation.getByText('Documentation navigation');
  await summary.focus();
  await page.keyboard.press('Enter');
  await expect(navigation.getByText('Missing', { exact: true })).toHaveText('Missing');
  expect(await navigation.getByText('Missing', { exact: true }).evaluate((element) => element.closest('[aria-disabled]')?.getAttribute('aria-disabled'))).toBe('true');
  await navigation.getByRole('link', { name: 'Guide' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Guide' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Guide', includeHidden: true })).toHaveAttribute('aria-current', 'page');
});

test.afterAll(async () => {
  if (process_ && process_.exitCode === null && process_.signalCode === null) {
    process_.kill('SIGTERM');
    await once(process_, 'exit');
  }
});

test('diagnostic preview labels omissions and serves only the supported snapshot', async ({ page }) => {
  const response = await page.goto(url);
  expect(response?.headers()['content-security-policy']).toContain("default-src 'none'");
  await expect(page.getByRole('status')).toContainText('incomplete and not publishable');
  await expect(page.getByText('missing.md — not rendered')).toBeVisible();
  await page.getByRole('link', { name: 'index.md' }).click();
  await expect(page.getByRole('heading', { name: 'Available' })).toBeVisible();
  await expect(page.getByRole('status')).toContainText('incomplete and not publishable');
  await expect(page.getByRole('img', { name: 'Pixel' })).toBeVisible();
  expect(await page.getByRole('img', { name: 'Pixel' }).evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(1);
  const image = await page.request.get(`${url}assets/pixel.png`);
  expect(image.headers()['content-type']).toBe('image/png');
  expect((await page.request.get(`${url}assets/missing.png`)).status()).toBe(404);
  expect((await page.request.post(`${url}assets/pixel.png`)).status()).toBe(405);
  await expect(page.getByText('Unavailable')).not.toHaveAttribute('href');
  await page.getByRole('link', { name: 'Guide' }).click();
  await expect(page.getByRole('heading', { name: 'Guide' })).toBeVisible();
  await page.getByRole('link', { name: 'Home' }).click();
  await expect(page.getByRole('heading', { name: 'Available' })).toBeVisible();
  await page.getByRole('link', { name: 'Diagram' }).click();
  await expect(page.getByText('Diagram source only.')).toBeVisible();
  await expect(page.locator('pre code.language-mermaid')).toContainText('sequenceDiagram');
  await expect(page.locator('svg')).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  const dimensions = await page.evaluate(() => ({ viewport: document.documentElement.clientWidth, page: document.documentElement.scrollWidth }));
  expect(dimensions.page).toBeLessThanOrEqual(dimensions.viewport);
  const table = page.getByRole('table');
  expect(await table.evaluate((element) => element.scrollWidth)).toBeLessThanOrEqual(await table.evaluate((element) => element.clientWidth));
  await expect(table).toBeVisible();
});
