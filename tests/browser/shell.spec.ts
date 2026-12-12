import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { buildSite, checkSite } from '@bijux/ui-core';

let pageUrl: string;
let server: Server;

test.beforeAll(async () => {
  await mkdir('artifacts/browser/fixtures', { recursive: true });
  const project = await mkdtemp(resolve('artifacts/browser/fixtures/site-'));
  await writeFile(resolve(project, 'bijux.toml'), '[docs]\nbase_path = "/preview/"\n');
  await mkdir(resolve(project, 'docs'));
  await mkdir(resolve(project, 'docs/guide'));
  await mkdir(resolve(project, 'docs/unsafe'));
  await mkdir(resolve(project, 'docs/notes'));
  await mkdir(resolve(project, 'docs/unverified'));
  await mkdir(resolve(project, 'docs/images'));
  await writeFile(resolve(project, 'docs/images/dot.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'));
  await writeFile(resolve(project, 'docs/images/demo.mp4'), Buffer.from('000000186674797069736f6d0000000069736f6d69736f32', 'hex'));
  await writeFile(resolve(project, 'docs/images/demo.vtt'), 'WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nHello.\n');
  await writeFile(resolve(project, 'docs/index.md'), '# Example\n\n[Jump](#details)\n\n[Guide](/preview/guide/#section)\n\n![Dot](/preview/images/dot.png)\n\n## Details\n\n```\n' + 'x'.repeat(200) + '\n```\n');
  await writeFile(resolve(project, 'docs/guide/index.md'), '# Guide\n\n## Section\n\n[Home](../index.md)\n\n```mermaid\nflowchart LR\nA --> B\n```\n\n```mermaid\nflowchart LR\nSource["source release"] --> Capture["captured identity"]\nCapture -. "trace backward" .-> Source\n```\n\n```mermaid\nflowchart LR\nContext["pollen and aDNA"] -. interpreted separately .-> Point[Nordic evidens]\nPoint --> Needed{"Ready?"}\nNeeded -->|yes| Region[RAÄ Sweden + evidence from northern monitoring]\n```\n');
  const untrusted = '<pre><code class="language-mermaid">flowchart LR\nX --&gt; Y\nclick X "https://example.invalid"</code></pre>\n\n';
  const overLimit = '<pre><code class="language-mermaid">flowchart LR\nL --&gt; R</code></pre>\n';
  await writeFile(resolve(project, 'docs/unsafe/index.md'), '# Diagram admission\n\n```mermaid\nflowchart LR\nA --> B\n```\n\n' + untrusted.repeat(19) + overLimit);
  await writeFile(resolve(project, 'docs/notes/index.md'), '# Notes\n\nA cited claim[^source].\n\n| Left | Center | Right |\n| :--- | :---: | ---: |\n| A | B | C |\n\n<figure><video controls aria-labelledby="clip-caption"><source src="../images/demo.mp4" type="video/mp4"><track kind="captions" src="../images/demo.vtt" srclang="en" label="English" default></video><figcaption id="clip-caption">Example clip</figcaption></figure>\n\n[^source]: Source detail.\n');
  await writeFile(resolve(project, 'docs/unverified/index.md'), '# Wrapped label\n\n```mermaid\nflowchart LR\nA["alpha  beta gamma delta epsilon zeta eta theta iota"] --> B\n```\n');
  await buildSite(project, 'artifacts/site');
  await checkSite(project, 'artifacts/site');
  const site = resolve(project, 'artifacts/site');
  const routes = new Map([['/preview/', 'index.html'], ['/preview/guide/', 'guide/index.html'], ['/preview/unsafe/', 'unsafe/index.html'], ['/preview/notes/', 'notes/index.html'], ['/preview/unverified/', 'unverified/index.html'], ['/preview/site-index.html', 'site-index.html'], ['/preview/theme.css', 'theme.css'], ['/preview/diagram-runtime.js', 'diagram-runtime.js'], ['/preview/images/dot.png', 'images/dot.png'], ['/preview/images/demo.mp4', 'images/demo.mp4'], ['/preview/images/demo.vtt', 'images/demo.vtt']]);
  server = createServer((request, response) => {
    const file = routes.get(request.url ?? '');
    if (!file) { response.writeHead(404).end(); return; }
    response.setHeader('content-type', file.endsWith('.css') ? 'text/css' : file.endsWith('.png') ? 'image/png' : file.endsWith('.mp4') ? 'video/mp4' : file.endsWith('.vtt') ? 'text/vtt' : file.endsWith('.js') ? 'text/javascript' : 'text/html');
    readFile(resolve(site, file)).then((content) => response.end(content)).catch(() => response.writeHead(500).end());
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('test server did not start');
  pageUrl = `http://127.0.0.1:${address.port}/preview/`;
});

test.afterAll(async () => {
  if (server) await new Promise<void>((done, fail) => server.close((error) => error ? fail(error) : done()));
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

test('ordinary links navigate between generated pages and support back', async ({ page }) => {
  await page.goto(pageUrl);
  await expect(page).toHaveTitle('Example');
  await page.getByRole('link', { name: 'Guide' }).click();
  await expect(page).toHaveTitle('Guide');
  await expect(page).toHaveURL(/\/guide\/#section$/);
  await expect(page.getByRole('heading', { name: 'Section' })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveTitle('Example');
  await expect(page.getByRole('heading', { name: 'Example' })).toBeVisible();
});

test('the page index makes generated pages reachable by keyboard', async ({ page }, testInfo) => {
  const tab = testInfo.project.name === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab';
  await page.goto(pageUrl);
  for (let count = 0; count < 3; count += 1) await page.keyboard.press(tab);
  await expect(page.getByRole('link', { name: 'All pages' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'All pages' })).toBeVisible();
  for (let count = 0; count < 4; count += 1) await page.keyboard.press(tab);
  await expect(page.getByRole('link', { name: 'Guide' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Section' })).toBeVisible();
  for (let count = 0; count < 2; count += 1) await page.keyboard.press(tab);
  await expect(page.getByRole('navigation', { name: 'Site' }).getByRole('link', { name: 'Home' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Example' })).toBeVisible();
});

test('local images load from the generated site', async ({ page }) => {
  await page.goto(pageUrl);
  const image = page.getByRole('img', { name: 'Dot' });
  await expect(image).toBeVisible();
  await expect.poll(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth)).toBe(1);
});

test('footnote references and backlinks navigate within the page', async ({ page }, testInfo) => {
  const tab = testInfo.project.name === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab';
  await page.goto(`${pageUrl}notes/`);
  for (let count = 0; count < 4; count += 1) await page.keyboard.press(tab);
  const reference = page.locator('a#fnref1');
  await expect(reference).toBeFocused();
  await expect(reference).toHaveAttribute('role', 'doc-noteref');
  await expect(reference).toHaveAttribute('aria-label', 'Footnote 1');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#fn1$/);
  await expect(page.locator('#fn1')).toContainText('Source detail.');
  const backlink = page.locator('a.footnote-backref');
  await expect(backlink).toHaveAttribute('aria-label', 'Back to reference 1');
  await backlink.click();
  await expect(page).toHaveURL(/#fnref1$/);
});

test('Markdown table cells retain their alignment', async ({ page }) => {
  await page.goto(`${pageUrl}notes/`);
  await expect(page.getByRole('columnheader', { name: 'Left' })).toHaveCSS('text-align', 'left');
  await expect(page.getByRole('columnheader', { name: 'Center' })).toHaveCSS('text-align', 'center');
  await expect(page.getByRole('cell', { name: 'C', exact: true })).toHaveCSS('text-align', 'right');
});

test('local video keeps controls, a caption and its routed source', async ({ page }) => {
  await page.goto(`${pageUrl}notes/`);
  const video = page.locator('video');
  await expect(video).toHaveAttribute('controls', '');
  await expect(video).toHaveAttribute('aria-labelledby', 'clip-caption');
  await expect(page.locator('#clip-caption')).toHaveText('Example clip');
  await expect(video.locator('source')).toHaveAttribute('src', '../images/demo.mp4');
  const track = video.locator('track');
  await expect(track).toHaveAttribute('src', '../images/demo.vtt');
  await track.evaluate((element: HTMLTrackElement) => { element.track.mode = 'hidden'; });
  await expect.poll(() => track.evaluate((element: HTMLTrackElement) => element.track.cues?.length ?? 0)).toBe(1);
});

test('renders a diagram and retains its source', async ({ page }) => {
  const externalRequests: string[] = [];
  page.on('request', (request) => {
    if (/^https?:/i.test(request.url()) && new URL(request.url()).origin !== new URL(pageUrl).origin) externalRequests.push(request.url());
  });
  await page.goto(`${pageUrl}guide/`);
  await expect(page.locator('pre[data-bijux-diagram-status="rendered"]')).toHaveCount(3);
  await expect(page.locator('.diagram-preview svg')).toHaveCount(3);
  for (const label of ['A', 'B']) {
    await expect(page.locator('.diagram-preview svg').first().locator('text').filter({ hasText: label })).toHaveCount(1);
  }
  for (const label of ['source release', 'captured identity', 'trace backward']) {
    await expect(page.locator('.diagram-preview svg').nth(1).locator('text').filter({ hasText: label })).toHaveCount(1);
  }
  for (const label of ['pollen and aDNA', 'interpreted separately', 'Nordic evidens', 'Ready?', 'yes', 'RAÄ Sweden + evidence from northern monitoring']) {
    await expect(page.locator('.diagram-preview svg').last().locator('text').filter({ hasText: label })).toHaveCount(1);
  }
  const diagram = page.locator('.diagram-preview').last();
  const wrapped = diagram.locator('svg text').filter({ hasText: 'RAÄ Sweden + evidence from northern monitoring' });
  expect(await wrapped.ariaSnapshot()).toContain('RAÄ Sweden + evidence from northern monitoring');
  await expect(wrapped.locator('[data-bijux-label-space]').first()).toHaveCount(1);
  const withSpace = await diagram.screenshot({ animations: 'disabled' });
  await wrapped.locator('[data-bijux-label-space]').evaluateAll((elements) => elements.forEach((element) => element.remove()));
  const withoutSpace = await diagram.screenshot({ animations: 'disabled' });
  expect(withSpace.equals(withoutSpace)).toBe(true);
  await expect(page.locator('pre code.language-mermaid').first()).toContainText('A --> B');
  await expect(page.locator('.diagram-preview script, .diagram-preview foreignObject')).toHaveCount(0);
  expect(externalRequests).toEqual([]);
});

test('keeps diagram source readable when the runtime is unavailable', async ({ page }) => {
  await page.route('**/diagram-runtime.js', (route) => route.abort());
  await page.goto(`${pageUrl}guide/`);
  await expect(page.locator('pre code.language-mermaid').first()).toBeVisible();
  await expect(page.locator('pre code.language-mermaid').first()).toContainText('A --> B');
  await expect(page.locator('.diagram-preview')).toHaveCount(0);
});

test('preserves source if a wrapped label cannot be verified', async ({ page }) => {
  await page.goto(`${pageUrl}unverified/`);
  await expect(page.locator('pre[data-bijux-diagram-status="error"]')).toBeVisible();
  await expect(page.locator('pre code.language-mermaid')).toContainText('alpha  beta');
  await expect(page.locator('.diagram-preview')).toHaveCount(0);
});

test('does not render a diagram smuggled through authored HTML', async ({ page }) => {
  const externalRequests: string[] = [];
  page.on('request', (request) => {
    if (/^https?:/i.test(request.url()) && new URL(request.url()).origin !== new URL(pageUrl).origin) externalRequests.push(request.url());
  });
  await page.goto(`${pageUrl}unsafe/`);
  await expect(page.locator('pre[data-bijux-diagram-status="rendered"]')).toHaveCount(1);
  const rejected = page.locator('pre[data-bijux-diagram-status="rejected"]');
  await expect(rejected).toHaveCount(20);
  await expect(rejected.first()).toBeVisible();
  await expect(rejected.first()).toContainText('click X');
  await expect(rejected.last()).toContainText('L --> R');
  await expect(page.locator('.diagram-preview svg')).toHaveCount(1);
  expect(externalRequests).toEqual([]);
});
