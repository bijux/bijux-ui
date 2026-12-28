import { appendFile, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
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
  await mkdir(resolve(project, 'docs/budget'));
  await mkdir(resolve(project, 'docs/unsafe'));
  await mkdir(resolve(project, 'docs/notes'));
  await mkdir(resolve(project, 'docs/unverified'));
  await mkdir(resolve(project, 'docs/images'));
  await writeFile(resolve(project, 'docs/images/dot.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'));
  await writeFile(resolve(project, 'docs/images/demo.mp4'), Buffer.from('000000186674797069736f6d0000000069736f6d69736f32', 'hex'));
  await writeFile(resolve(project, 'docs/images/demo.vtt'), 'WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nHello.\n');
  await writeFile(resolve(project, 'docs/index.md'), '# Example\n\n[Jump](#details)\n\n[Guide](/preview/guide/#section)\n\n![Dot](/preview/images/dot.png)\n\n## Details\n\nInput documents\n: The original documents.\n\n- [x] Finished\n- [ ] Remaining\n- [ ] Read [section details](/preview/guide/#section)\n\n```\n' + 'x'.repeat(200) + '\n```\n\n```html\n<script>example & more</script>\n```\n');
  await appendFile(resolve(project, 'docs/index.md'), '\n{globalThis.bijuxAuthoredExpressionExecuted = true}\n');
  await appendFile(resolve(project, 'docs/index.md'), '\nWater is H<sub>2</sub>O; area uses m<sup>2</sup>.\n');
  await writeFile(resolve(project, 'docs/guide/index.md'), '# Guide\n\n<span id="bijux-diagram-source-0">Existing anchor</span>\n\n## Section\n\n[Home](../index.md)\n\n```mermaid\nflowchart LR\nA --> B\n```\n\n```mermaid\nflowchart LR\nSource["source release"]\nSource --> Capture["captured identity"]\nCapture -. "trace backward" .-> Source\n```\n\n```mermaid\nflowchart LR\nContext["pollen and aDNA"] -. interpreted separately .-> Point[Nordic evidens]\nPoint --> Needed{"Ready?"}\nNeeded -->|yes| Region[RAÄ Sweden + evidence from northern monitoring]\n```\n\n```mermaid\nflowchart LR\nA["makes/packages/<package>.mk"] --> B["source/<target> with additional words"]\n```\n\n```mermaid\nflowchart LR\nA["literal/<script>"] --> B\n```\n\n```mermaid\nflowchart TB\nsubgraph Outer["data/ — governing evidence state"]\nsubgraph Inner[Nested group]\nA[Human samples]\nend\nend\nOuter --> B[Scope]\n```\n');
  await appendFile(resolve(project, 'docs/guide/index.md'), '\n```mermaid\nflowchart LR\nsource["Source identity<br/>and provenance"] --> result["Visible output"]\nresult --> literal["Literal text<br/>literal/<script>"]\nresult -->|"shared files and checks"| consumer\nconsumer <--> source\n```\n');
  await appendFile(resolve(project, 'docs/guide/index.md'), '\n```mermaid\nsequenceDiagram\nparticipant Author\nparticipant Review as Pull request checks\nAuthor->>Review: request review\nReview-->>Author: reviewable plan\n```\n\n```mermaid\nstateDiagram-v2\n[*] --> Planned\nPlanned --> Complete: checks pass\n```\n');
  await appendFile(resolve(project, 'docs/guide/index.md'), '\n```mermaid\nflowchart LR\nowner --> proof --> intent --> acceptance\nA{Claim supported?}\nA -- yes --> Y[Accept coherent unit]\nA -- no --> N[Request narrower claim]\n```\n');
  const untrusted = '<pre><code class="language-mermaid">flowchart LR\nX --&gt; Y\nclick X "https://example.invalid"</code></pre>\n\n';
  const overLimit = '<pre><code class="language-mermaid">flowchart LR\nL --&gt; R</code></pre>\n';
  await writeFile(resolve(project, 'docs/unsafe/index.md'), '# Diagram admission\n\n```mermaid\nflowchart LR\nA --> B\n```\n\n' + untrusted.repeat(19) + overLimit);
  await writeFile(resolve(project, 'docs/notes/index.md'), '# Notes\n\nA cited claim[^source].\n\n| Left | Center | Right |\n| :--- | :---: | ---: |\n| A | B | C |\n\n<figure><video controls aria-labelledby="clip-caption"><source src="../images/demo.mp4" type="video/mp4"><track kind="captions" src="../images/demo.vtt" srclang="en" label="English" default></video><figcaption id="clip-caption">Example clip</figcaption></figure>\n\n[^source]: Source detail.\n');
  await appendFile(resolve(project, 'docs/notes/index.md'), '\n!!! warning "Caution"\n    Read carefully.\n\n    ??? tip "More detail"\n        Hidden explanation.\n\n=== "Source"\n    Original input.\n\n=== "Result"\n    Generated output.\n');
  const wideCells = Array.from({ length: 24 }, (_, index) => `column${index}`).join(' | ');
  const wideSeparators = Array.from({ length: 24 }, () => '---').join(' | ');
  await appendFile(resolve(project, 'docs/notes/index.md'), `\n| ${wideCells} |\n| ${wideSeparators} |\n| ${wideCells} |\n`);
  await writeFile(resolve(project, 'docs/unverified/index.md'), '# Wrapped label\n\n```mermaid\nflowchart LR\nA["alpha  beta gamma delta epsilon zeta eta theta iota"] --> B\n```\n');
  const budget = [...Array.from({ length: 249 }, () => 'A --> B --> C'), 'A --- B', 'C --> D'];
  await writeFile(resolve(project, 'docs/budget/index.md'), '# Edge budget\n\n```mermaid\nflowchart LR\n' + budget.join('\n') + '\n```\n');
  await buildSite(project, 'artifacts/site');
  await checkSite(project, 'artifacts/site');
  const site = resolve(project, 'artifacts/site');
  const routes = new Map([['/preview/', 'index.html'], ['/preview/guide/', 'guide/index.html'], ['/preview/budget/', 'budget/index.html'], ['/preview/unsafe/', 'unsafe/index.html'], ['/preview/notes/', 'notes/index.html'], ['/preview/unverified/', 'unverified/index.html'], ['/preview/site-index.html', 'site-index.html'], ['/preview/search.html', 'search.html'], ['/preview/search-index.json', 'search-index.json'], ['/preview/search-runtime.js', 'search-runtime.js'], ['/preview/theme.css', 'theme.css'], ['/preview/diagram-runtime.js', 'diagram-runtime.js'], ['/preview/code-copy-runtime.js', 'code-copy-runtime.js'], ['/preview/images/dot.png', 'images/dot.png'], ['/preview/images/demo.mp4', 'images/demo.mp4'], ['/preview/images/demo.vtt', 'images/demo.vtt']]);
  server = createServer((request, response) => {
    const file = routes.get(request.url ?? '');
    if (!file) { response.writeHead(404).end(); return; }
    response.setHeader('content-type', file.endsWith('.css') ? 'text/css' : file.endsWith('.png') ? 'image/png' : file.endsWith('.mp4') ? 'video/mp4' : file.endsWith('.vtt') ? 'text/vtt' : file.endsWith('.json') ? 'application/json' : file.endsWith('.js') ? 'text/javascript' : 'text/html');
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

test('diagram runtime renders the exact shared edge limit and refuses an added undirected edge', async ({ page }) => {
  await page.goto(`${pageUrl}budget/`);
  await expect(page.locator('pre[data-bijux-diagram-status="rendered"]')).toHaveCount(1);
  await expect(page.locator('figure.diagram-preview svg')).toHaveCount(1);
  await page.route('**/preview/budget/', async (route) => {
    const response = await route.fetch();
    const html = await response.text();
    expect(html.match(/<code class="language-mermaid">/g)).toHaveLength(1);
    await route.fulfill({ response, body: html.replace('</code>', 'D --- A\n</code>') });
  });
  await page.reload();
  await expect(page.locator('pre[data-bijux-diagram-status="rejected"]')).toHaveCount(1);
  await expect(page.locator('figure.diagram-preview svg')).toHaveCount(0);
});

test('does not execute an authored framework expression in the browser', async ({ page }) => {
  await page.addInitScript(() => { (globalThis as typeof globalThis & { bijuxAuthoredExpressionExecuted?: boolean }).bijuxAuthoredExpressionExecuted = false; });
  await page.goto(pageUrl);
  await expect(page.locator('main')).toContainText('{globalThis.bijuxAuthoredExpressionExecuted = true}');
  const executed = await page.evaluate(() => (globalThis as typeof globalThis & { bijuxAuthoredExpressionExecuted?: boolean }).bijuxAuthoredExpressionExecuted);
  expect(executed).toBe(false);
});

test('definition and task lists remain readable without JavaScript', async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 390, height: 844 } });
  try {
    const page = await context.newPage();
    await page.goto(pageUrl);
    await expect(page.locator('dt', { hasText: 'Input documents' })).toBeVisible();
    await expect(page.locator('dd', { hasText: 'The original documents.' })).toBeVisible();
    const finished = page.getByRole('checkbox', { name: 'Finished' });
    const remaining = page.getByRole('checkbox', { name: 'Remaining' });
    await expect(finished).toBeDisabled();
    await expect(finished).toBeChecked();
    await expect(remaining).toBeDisabled();
    await expect(remaining).not.toBeChecked();
    await expect(page.getByRole('checkbox', { name: 'Read section details' })).toBeDisabled();
    await page.getByRole('link', { name: 'section details' }).click();
    await expect(page.getByRole('heading', { name: 'Section' })).toBeVisible();
  } finally {
    await context.close();
  }
});

test('nested callouts and grouped reading sections work without JavaScript', async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 390, height: 844 } });
  try {
    const page = await context.newPage();
    await page.goto(`${pageUrl}notes/`);
    await expect(page.getByText('Read carefully.')).toBeVisible();
    const summary = page.locator('summary', { hasText: 'More detail' });
    await expect(page.getByText('Hidden explanation.')).toBeHidden();
    await summary.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByText('Hidden explanation.')).toBeVisible();
    await expect(page.getByText('Original input.')).toBeVisible();
    await expect(page.getByText('Generated output.')).toBeVisible();
    const width = await page.evaluate(() => ({ viewport: document.documentElement.clientWidth, page: document.documentElement.scrollWidth }));
    expect(width.page).toBeLessThanOrEqual(width.viewport);
  } finally {
    await context.close();
  }
});

test('highlighted code remains selectable without JavaScript', async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 390, height: 844 } });
  try {
    const page = await context.newPage();
    await page.goto(pageUrl);
    const code = page.locator('pre code.language-html');
    await expect(code).toHaveText('<script>example & more</script>\n');
    await expect(code.locator('span')).not.toHaveCount(0);
    await expect(code.locator('script')).toHaveCount(0);
    await expect(page.locator('script[src*="highlight"]')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Copy code block/ })).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test('code copy uses exact text and reports clipboard failures', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: async (text: string) => { (window as Window & { copied?: string }).copied = text; },
    } });
  });
  await page.goto(pageUrl);
  const button = page.getByRole('button', { name: 'Copy code block 2' });
  const status = page.locator('.code-copy-status').nth(1);
  await button.focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => page.evaluate(() => (window as Window & { copied?: string }).copied)).toBe('<script>example & more</script>\n');
  await expect(status).toContainText('Code copied.');
  await expect(button).toBeFocused();
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => { throw new Error('denied'); } } });
  });
  await button.focus();
  await page.keyboard.press('Enter');
  await expect(status).toContainText('Copy unavailable. Select the code to copy.');
  await expect(button).toBeFocused();
  await expect(page.locator('pre code.language-html')).toHaveText('<script>example & more</script>\n');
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
  const guidePosition = await page.getByRole('link', { name: 'Guide', exact: true }).evaluate((element) =>
    [...document.querySelectorAll('a[href]')].indexOf(element));
  expect(guidePosition).toBeGreaterThanOrEqual(0);
  expect(guidePosition).toBeLessThan(20);
  for (let index = 0; index <= guidePosition; index += 1) {
    await page.keyboard.press(tab);
    await expect(page.locator('a[href]').nth(index)).toBeFocused();
  }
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
  for (let count = 0; count < 5; count += 1) await page.keyboard.press(tab);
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

test('search finds local pages and supports keyboard navigation', async ({ page }, testInfo) => {
  await page.goto(pageUrl);
  await page.getByRole('link', { name: 'Search', exact: true }).click();
  const query = page.getByRole('searchbox', { name: 'Search the site' });
  await query.fill('source detail');
  await expect(page.getByRole('status')).toHaveText('1 result.');
  const result = page.getByRole('link', { name: 'Notes', exact: true });
  await expect(result).toBeVisible();
  await query.focus();
  await page.keyboard.press(testInfo.project.name === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab');
  await expect(result).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Notes' })).toBeVisible();
  await page.goBack();
  await query.fill('example & more');
  await expect(page.getByRole('link', { name: 'Example', exact: true })).toBeVisible();
  const rawIndex = await (await page.request.get(`${pageUrl}search-index.json`)).text();
  expect(rawIndex).not.toMatch(/[<>&]/);
  await query.fill('section');
  const headingResult = page.getByRole('link', { name: 'Guide — Section', exact: true });
  await expect(headingResult).toBeVisible();
  await headingResult.click();
  await expect(page).toHaveURL(/\/preview\/guide\/#section$/);
  await page.goBack();
  await query.fill('not-present-anywhere');
  await expect(page.getByRole('status')).toHaveText('0 results.');
  await query.fill('a b c d e f g h i j k');
  await expect(page.getByRole('status')).toHaveText('Use at most 10 search terms.');
});

test('search validates result paths, renders titles as text and caps displayed results', async ({ page }) => {
  await page.route('**/search-index.json', (route) => route.fulfill({ json: [{ title: 'Bad', href: 'https://example.invalid/', text: 'test' }] }));
  await page.goto(`${pageUrl}search.html`);
  await expect(page.getByRole('status')).toHaveText('Search is unavailable. Use the all-pages index instead.');
  await page.unrouteAll();
  await page.route('**/search-index.json', (route) => route.fulfill({ json: [{ title: '<img src=x>', href: 'guide/', text: 'test' }] }));
  await page.reload();
  await page.getByRole('searchbox', { name: 'Search the site' }).fill('test');
  await expect(page.getByRole('link', { name: '<img src=x>' })).toBeVisible();
  await expect(page.locator('#site-search-results img')).toHaveCount(0);
  await page.unrouteAll();
  await page.route('**/search-index.json', (route) => route.fulfill({ json: Array.from({ length: 21 }, (_, index) => ({ title: `Page ${index}`, href: 'guide/', text: 'test' })) }));
  await page.reload();
  await page.getByRole('searchbox', { name: 'Search the site' }).fill('test');
  await expect(page.getByRole('status')).toHaveText('21 results; showing the first 20.');
  await expect(page.locator('#site-search-results li')).toHaveCount(20);
});

test('search offers the page index when scripts are disabled', async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  try {
    const page = await context.newPage();
    await page.goto(`${pageUrl}search.html`);
    await expect(page.getByText('Search requires JavaScript. Use the all-pages index instead if scripts are unavailable.')).toBeVisible();
    await page.getByRole('link', { name: 'All pages' }).click();
    await expect(page.getByRole('heading', { name: 'All pages' })).toBeVisible();
  } finally { await context.close(); }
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
  await expect(page.locator('pre[data-bijux-diagram-status="rendered"]')).toHaveCount(10);
  await expect(page.locator('.diagram-preview svg')).toHaveCount(10);
  await expect(page.getByRole('figure', { name: 'Flowchart diagram' }).first()).toHaveAccessibleDescription(/A --> B/);
  await expect(page.locator('pre[data-bijux-diagram-status="rendered"]').first()).toHaveAttribute('id', 'bijux-diagram-source-0-source');
  await expect(page.locator('#bijux-diagram-source-0')).toHaveText('Existing anchor');
  await expect(page.getByRole('figure', { name: 'Sequence diagram' })).toHaveAccessibleDescription(/Author->>Review/);
  await expect(page.getByRole('figure', { name: 'State diagram' })).toHaveAccessibleDescription(/Planned --> Complete/);
  for (const label of ['A', 'B']) {
    await expect(page.locator('.diagram-preview svg').first().locator('text').filter({ hasText: label })).toHaveCount(1);
  }
  for (const label of ['source release', 'captured identity', 'trace backward']) {
    await expect(page.locator('.diagram-preview svg').nth(1).locator('text').filter({ hasText: label })).toHaveCount(1);
  }
  for (const label of ['pollen and aDNA', 'interpreted separately', 'Nordic evidens', 'Ready?', 'yes', 'RAÄ Sweden + evidence from northern monitoring']) {
    await expect(page.locator('.diagram-preview svg').nth(2).locator('text').filter({ hasText: label })).toHaveCount(1);
  }
  const diagram = page.locator('.diagram-preview').nth(2);
  const wrapped = diagram.locator('svg text').filter({ hasText: 'RAÄ Sweden + evidence from northern monitoring' });
  expect(await wrapped.ariaSnapshot()).toContain('RAÄ Sweden + evidence from northern monitoring');
  await expect(wrapped.locator('[data-bijux-label-space]').first()).toHaveCount(1);
  const withSpace = await diagram.screenshot({ animations: 'disabled' });
  await wrapped.locator('[data-bijux-label-space]').evaluateAll((elements) => elements.forEach((element) => element.remove()));
  const withoutSpace = await diagram.screenshot({ animations: 'disabled' });
  expect(withSpace.equals(withoutSpace)).toBe(true);
  const placeholder = page.locator('.diagram-preview svg').nth(3).locator('text').filter({ hasText: 'makes/packages/<package>.mk' });
  await expect(placeholder).toHaveCount(1);
  expect(await placeholder.ariaSnapshot()).toContain('makes/packages/<package>.mk');
  const contained = await placeholder.evaluate((text) => {
    const shape = text.closest('g.node')?.querySelector('rect, polygon, path');
    if (!shape) return false;
    const label = text.getBoundingClientRect();
    const node = shape.getBoundingClientRect();
    return label.left >= node.left && label.right <= node.right && label.top >= node.top && label.bottom <= node.bottom;
  });
  expect(contained).toBe(true);
  const mixedWrap = page.locator('.diagram-preview svg').nth(3).locator('text').filter({ hasText: 'source/<target> with additional words' });
  await expect(mixedWrap).toHaveCount(1);
  expect(await mixedWrap.ariaSnapshot()).toContain('source/<target> with additional words');
  await expect(page.locator('.diagram-preview svg').nth(4).locator('text').filter({ hasText: 'literal/<script>' })).toHaveCount(1);
  const grouped = page.locator('.diagram-preview svg').nth(5);
  await expect(grouped.locator('.cluster')).toHaveCount(2);
  for (const label of ['data/ — governing evidence state', 'Nested group', 'Human samples', 'Scope']) {
    await expect(grouped.locator('text').filter({ hasText: label })).toHaveCount(1);
  }
  const brokenLabel = page.locator('.diagram-preview svg').nth(6).locator('text').filter({ hasText: 'Source identity and provenance' });
  await expect(brokenLabel).toHaveCount(1);
  expect(await brokenLabel.ariaSnapshot()).toContain('Source identity and provenance');
  await expect(brokenLabel.locator('tspan.text-outer-tspan.row')).toHaveCount(2);
  const literalLabel = page.locator('.diagram-preview svg').nth(6).locator('text').filter({ hasText: 'Literal text literal/<script>' });
  await expect(literalLabel).toHaveCount(1);
  expect(await literalLabel.ariaSnapshot()).toContain('Literal text literal/<script>');
  await expect(page.locator('.diagram-preview svg').nth(6).locator('text').filter({ hasText: 'shared files and checks' })).toHaveCount(1);
  await expect(page.locator('.diagram-preview svg').nth(6).locator('path[marker-start][marker-end]')).toHaveCount(1);
  await expect(page.locator('.diagram-preview svg').nth(6).locator('path[marker-end]:not([marker-start])')).toHaveCount(3);
  await expect(page.locator('.diagram-preview svg').nth(7)).toContainText('request review');
  await expect(page.locator('.diagram-preview svg').nth(7).locator('[marker-end]')).toHaveCount(2);
  await expect(page.locator('.diagram-preview svg').nth(8)).toContainText('checks pass');
  await expect(page.locator('.diagram-preview svg').nth(9)).toContainText('Claim supported?');
  await expect(page.locator('.diagram-preview svg').nth(9)).toContainText('Accept coherent unit');
  await expect(page.locator('.diagram-preview svg').nth(9)).toContainText('yes');
  await expect(page.locator('.diagram-preview svg').nth(8).locator('[marker-end]')).toHaveCount(2);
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


test('preserves passive scientific notation in the browser', async ({ page }) => {
  await page.goto(pageUrl);
  await expect(page.locator('main sub')).toHaveText('2');
  await expect(page.locator('main sup')).toHaveText('2');
  await expect(page.locator('main')).toContainText('Water is H2O; area uses m2.');
});


test('wide tables remain reachable without widening the mobile page', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto(`${pageUrl}notes/`);
  const region = page.getByRole('region', { name: 'Scrollable table' }).last();
  await expect(region).toBeVisible();
  await region.focus();
  await expect(region).toBeFocused();
  expect(await region.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => region.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);
  const size = await page.evaluate(() => ({ viewport: document.documentElement.clientWidth, page: document.documentElement.scrollWidth }));
  expect(size.page).toBeLessThanOrEqual(size.viewport);
});
