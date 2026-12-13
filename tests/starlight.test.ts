import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { parse, serializeOuter, type DefaultTreeAdapterTypes } from 'parse5';

type Document = { path: string; output: string; content: string };
type Build = (input: { title: string; basePath: string; documents: Document[]; images: never[]; navigation?: { label: string; page: string }[]; redirects?: { from: string; to: string }[] }, staging: string, output: string) => Promise<void>;
const moduleUrl = pathToFileURL(resolve('packages/core/dist/rendering/starlight/build.js')).href;
const { buildStarlight } = await import(moduleUrl) as { buildStarlight: Build };

test('builds a sanitized site with real Markdown content and rejects executable source extensions', async () => {
  await mkdir('artifacts/starlight-tests', { recursive: true });
  const root = await mkdtemp(resolve('artifacts/starlight-tests/build-'));
  const input = { title: 'Example', basePath: '/pilot/', images: [] as never[], navigation: [{ label: 'Read guide', page: 'guide/index.md' }], redirects: [{ from: 'old/index.md', to: 'guide/index.md#details' }], documents: [
    { path: 'index.md', output: 'index.html', content: '---\ntitle: Home\ndescription: Real reading\naudience: mixed\n---\n# Home\n\n[Guide](guide/index.md#details)\n\n<script>globalThis.bad = true</script>\n\n<img src="x" onerror="globalThis.bad = true">\n\n<a href="javascript:alert(1)">unsafe</a>\n\n{{ 7 * 7 }}\n' },
    { path: 'guide/index.md', output: 'guide/index.html', content: '---\ntitle: Guide\n---\n# Guide\n\n## Details\n\nA readable page.\n' },
  ] };
  await buildStarlight(input, resolve(root, 'staging'), resolve(root, 'site'));
  const html = await readFile(resolve(root, 'site/index.html'), 'utf8');
  const document = parse(html);
  let article: DefaultTreeAdapterTypes.Element | undefined;
  const visit = (node: DefaultTreeAdapterTypes.Node): void => {
    if ('attrs' in node && node.attrs.some((a) => a.name === 'class' && a.value.split(/\s+/).includes('sl-markdown-content'))) article = node;
    if ('childNodes' in node) node.childNodes.forEach(visit);
  };
  visit(document);
  assert.ok(article, 'rendered article exists');
  const content = serializeOuter(article);
  assert.match(content, /readable|Home/);
  assert.match(content, /guide\/#details/);
  assert.match(content, /\{\{ 7 \* 7 \}\}/);
  assert.doesNotMatch(content, /globalThis\.bad|onerror|javascript:alert/);
  assert.match(html, /name="description" content="Real reading"/);
  assert.match(html, /name="robots" content="noindex,nofollow"/);
  assert.match(await readFile(resolve(root, 'site/404.html'), 'utf8'), /name="robots" content="noindex,nofollow"/);
  assert.doesNotMatch(html, /example\.invalid/);
  assert.match(await readFile(resolve(root, 'site/favicon.svg'), 'utf8'), /<svg/);
  assert.match(await readFile(resolve(root, 'site/guide/index.html'), 'utf8'), /id="details"/);
  assert.match(html, /href="\/pilot\/guide\/"[^>]*>.*?Read guide/s);
  const redirect = await readFile(resolve(root, 'site/old/index.html'), 'utf8');
  assert.match(redirect, /content="noindex"/);
  assert.match(redirect, /\.\.\/guide\/#details/);
  assert.match(await readFile(resolve(root, 'site/redirect-runtime.js'), 'utf8'), /location\.replace/);
  const unsafe = { ...input, documents: [{ path: 'index.mdx', output: '', content: 'export const value = 1' }] };
  await assert.rejects(buildStarlight(unsafe, resolve(root, 'unsupported'), resolve(root, 'rejected')), /unsupported Starlight document path/);
  const missing = { ...input, navigation: [{ label: 'Missing', page: 'missing.md' }] };
  await assert.rejects(buildStarlight(missing, resolve(root, 'missing-nav'), resolve(root, 'missing-site')), /navigation page is missing/);
  const anchor = { ...input, navigation: [{ label: 'Detail', page: 'guide/index.md#details' }] };
  await assert.rejects(buildStarlight(anchor, resolve(root, 'anchored-nav'), resolve(root, 'anchored-site')), /navigation heading is not yet supported/);
});
