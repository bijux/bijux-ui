import { createServer, type Server } from 'node:http';
import { mkdir, mkdtemp, readFile } from 'node:fs/promises';
import { extname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test } from '@playwright/test';

let server: Server;
let url: string;
let tamper = false;

test.beforeAll(async () => {
  await mkdir('artifacts/browser/fixtures', { recursive: true });
  const root = await mkdtemp(resolve('artifacts/browser/fixtures/starlight-diagrams-'));
  const { buildStarlight } = await import(pathToFileURL(resolve('packages/core/dist/rendering/starlight/build.js')).href);
  await buildStarlight({ title: 'Diagram test', basePath: '/pilot/', images: [], documents: [
    { path: 'index.md', output: 'index.html', content: '# Diagrams\n\n```mermaid\nflowchart LR\nA[Research] --> B[Evidence]\n```\n\n```mermaid\nsequenceDiagram\nAlice->>Bob: Evidence\n```\n' },
  ] }, resolve(root, 'stage'), resolve(root, 'site'));
  const site = resolve(root, 'site');
  server = createServer(async (request, response) => {
    const path = new URL(request.url ?? '/', 'http://localhost').pathname;
    if (!path.startsWith('/pilot/') || path.includes('..')) { response.writeHead(404).end(); return; }
    const relative = path.slice('/pilot/'.length);
    const target = resolve(site, relative.endsWith('/') || !relative ? `${relative}index.html` : relative);
    if (!target.startsWith(`${site}/`)) { response.writeHead(404).end(); return; }
    try {
      let content = await readFile(target);
      if (tamper && relative === 'diagram-broker.js') content = Buffer.from('window.tampered = true;');
      const mime: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.css': 'text/css', '.svg': 'image/svg+xml' };
      response.setHeader('Content-Type', mime[extname(target)] ?? 'application/octet-stream');
      if (relative === 'diagram-broker.js') response.setHeader('Access-Control-Allow-Origin', '*');
      response.end(content);
    } catch { response.writeHead(404).end(); }
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('test server did not start');
  url = `http://127.0.0.1:${address.port}/pilot/`;
});

test.afterAll(async () => { await new Promise<void>((done, fail) => server.close((error) => error ? fail(error) : done())); });

test('renders diagrams in scriptless frames and retains their source', async ({ page }) => {
  const outside: string[] = [];
  page.on('request', (request) => { if (!request.url().startsWith(url)) outside.push(request.url()); });
  await page.goto(url);
  const blocks = page.locator('pre[data-language="mermaid"]');
  await expect(blocks).toHaveCount(2);
  for (let index = 0; index < 2; index++) {
    await blocks.nth(index).scrollIntoViewIfNeeded();
    await expect(blocks.nth(index)).toHaveAttribute('data-bijux-diagram-status', /^(rendered|failed)$/, { timeout: 25_000 });
    await expect(blocks.nth(index)).toHaveAttribute('data-bijux-diagram-status', 'rendered');
  }
  const frames = page.locator('iframe[sandbox=""]');
  await expect(frames).toHaveCount(2);
  await expect(page.frameLocator('iframe[sandbox=""]').first().locator('svg')).toContainText('Research');
  await expect(page.frameLocator('iframe[sandbox=""]').nth(1).locator('svg')).toContainText('Alice');
  await expect(blocks.first()).toContainText('flowchart');
  expect(outside).toEqual([]);
});

test('keeps the source when the renderer fails its integrity check', async ({ page }) => {
  tamper = true;
  try {
    await page.goto(url);
    const block = page.locator('pre[data-language="mermaid"]').first();
    await block.scrollIntoViewIfNeeded();
    await expect(block).toHaveAttribute('data-bijux-diagram-status', 'failed', { timeout: 25_000 });
    await expect(block).toContainText('Research');
    await expect(page.locator('iframe[sandbox=""]')).toHaveCount(0);
  } finally { tamper = false; }
});
