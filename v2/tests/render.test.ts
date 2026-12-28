import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { appendFile, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { relative, resolve } from 'node:path';
import { test } from 'node:test';
import { prepareShowcase } from '../tooling/showcase-project.js';
import MarkdownIt from 'markdown-it';
import { parseFragment, type DefaultTreeAdapterTypes } from 'parse5';
import { tasklist } from '@mdit/plugin-tasklist';
import { analyzeLegacyConfiguration, buildSite, checkSite, diagnosticPreview, inspectProject, planSite, renderMarkdown } from '@bijux/ui-core';

test('renders Markdown and escapes raw HTML', () => {
  const result = renderMarkdown('# Hello\n\n<script>alert(1)</script>\n');
  assert.match(result, /<h1 id="hello">Hello<\/h1>/);
  assert.match(result, /&lt;script&gt;/);
  assert.doesNotMatch(result, /<script>/);
});

test('treats framework expressions in authored Markdown as inert text', async () => {
  const project = await fixture();
  const marker = 'bijuxAuthoredExpressionExecuted';
  const expression = `{globalThis.${marker} = true}`;
  const scope = globalThis as typeof globalThis & Record<string, unknown>;
  assert.equal(scope[marker], undefined);
  await writeFile(resolve(project, 'docs/index.md'), `# Content\n\n${expression}\n`);
  await buildSite(project, 'artifacts/site');
  await checkSite(project, 'artifacts/site');
  const html = await readFile(resolve(project, 'artifacts/site/index.html'), 'utf8');
  assert.ok(html.includes(expression), 'the expression remains visible as authored content');
  assert.equal(scope[marker], undefined, 'authored text must not run during rendering');
});

test('build-time code highlighting preserves exact text and reports fallback', async () => {
  const codeText = (html: string): string => {
    let result = '';
    const visit = (node: DefaultTreeAdapterTypes.Node, inCode = false): void => {
      const inside = inCode || ('tagName' in node && node.tagName === 'code');
      if (inside && node.nodeName === '#text' && 'value' in node) result += node.value;
      if ('childNodes' in node) node.childNodes.forEach((child) => visit(child, inside));
    };
    visit(parseFragment(html));
    return result;
  };
  const source = 'if test "<script>alert(1)</script>"; then echo "$value"; fi\n';
  const highlighted = renderMarkdown(`\`\`\`bash\n${source}\`\`\`\n`);
  assert.match(highlighted, /class="hljs-keyword"/);
  assert.doesNotMatch(highlighted, /<script>/);
  assert.equal(codeText(highlighted), source);
  const unusual = 'α & < > "\n';
  const fallback = renderMarkdown(`\`\`\`unrecognized-language\n${unusual}\`\`\`\n`);
  assert.match(fallback, /Code is shown without syntax highlighting/);
  assert.equal(codeText(fallback), unusual);
  const boundary = `${'x'.repeat(65_535)}\n`;
  const boundaryResult = renderMarkdown(`\`\`\`python\n${boundary}\`\`\`\n`);
  assert.doesNotMatch(boundaryResult, /code-fallback/);
  assert.equal(codeText(boundaryResult), boundary);
  const large = `${'x'.repeat(65_536)}\n`;
  const largeResult = renderMarkdown(`\`\`\`python\n${large}\`\`\`\n`);
  assert.match(largeResult, /Code is shown without syntax highlighting/);
  assert.equal(codeText(largeResult), large);
  const multibyte = `${'é'.repeat(32_768)}\n`;
  const multibyteResult = renderMarkdown(`\`\`\`python\n${multibyte}\`\`\`\n`);
  assert.match(multibyteResult, /Code is shown without syntax highlighting/);
  assert.equal(codeText(multibyteResult), multibyte);
  assert.match(renderMarkdown('```python\ndef sample():\n    return 1\n```\n'), /hljs-keyword/);
  assert.doesNotMatch(renderMarkdown('```text\nplain\n```\n'), /code-fallback/);
  const project = await fixture();
  await writeFile(resolve(project, 'docs/index.md'), `# Code\n\n\`\`\`bash\n${source}\`\`\`\n`);
  await buildSite(project, 'artifacts/site');
  await checkSite(project, 'artifacts/site');
  const page = await readFile(resolve(project, 'artifacts/site/index.html'), 'utf8');
  assert.equal(codeText(page), source);
  assert.match(await readFile(resolve(project, 'artifacts/site/search-index.json'), 'utf8'), /echo/);
});

test('code-copy runtime is scoped to code pages and verified with the site', async () => {
  const project = await fixture();
  const plain = await planSite(project);
  assert.ok(!plain.outputs.some((item) => item.path === 'code-copy-runtime.js'));
  await writeFile(resolve(project, 'docs/index.md'), '# Code\n\n```bash\necho hi\n```\n\n```mermaid\nflowchart LR\nA --> B\n```\n');
  const plan = await planSite(project);
  assert.ok(plan.outputs.some((item) => item.path === 'code-copy-runtime.js'));
  assert.ok(plan.outputs.some((item) => item.path === 'diagram-runtime.js'));
  await buildSite(project, 'artifacts/site');
  const html = await readFile(resolve(project, 'artifacts/site/index.html'), 'utf8');
  assert.match(html, /src="code-copy-runtime\.js"/);
  assert.match(html, /src="diagram-runtime\.js"/);
  await checkSite(project, 'artifacts/site');
  await appendFile(resolve(project, 'artifacts/site/code-copy-runtime.js'), '\n// modified\n');
  await assert.rejects(checkSite(project, 'artifacts/site'), /stale or modified/);
});

test('reading components preserve nested content, references and search without scripts', async () => {
  const project = await fixture();
  const content = '# Home\n\n[Jump](#nested-section)\n\n!!! warning "Read this"\n    See [guide](guide.md#details).\n\n    ???+ note "More"\n        ### Nested section\n\n        Nested **context** and [guide](guide.md#details).\n\n=== "First"\n    First content.\n\n=== "Second"\n    Second content.\n\n??? tip "Closed"\n    Hidden until opened.\n';
  await writeFile(resolve(project, 'docs/index.md'), content);
  await writeFile(resolve(project, 'docs/guide.md'), '# Guide\n\n## Details\n');
  const report = await inspectProject(project);
  assert.ok(!report.diagnostics.some((item) => item.code === 'DOCUMENT_SYNTAX'));
  assert.ok(report.documents.find((item) => item.path === 'index.md')?.references.some((item) => item.destination === 'guide.md#details'));
  await buildSite(project, 'artifacts/site');
  await checkSite(project, 'artifacts/site');
  const html = await readFile(resolve(project, 'artifacts/site/index.html'), 'utf8');
  assert.match(html, /reading-callout-warning/);
  assert.match(html, /<details open(?:="")?>\s*<summary class="reading-component-title">More<\/summary>/);
  assert.match(html, /<details>\s*<summary class="reading-component-title">Closed<\/summary>/);
  assert.match(html, /<summary class="reading-component-title">First<\/summary>/);
  assert.match(html, /<summary class="reading-component-title">Second<\/summary>/);
  assert.match(html, /href="guide\/#details"/);
  assert.match(html, /id="nested-section"/);
  assert.match(html, /href="#nested-section"/);
  const search = await readFile(resolve(project, 'artifacts/site/search-index.json'), 'utf8');
  assert.match(search, /Nested context/);
  assert.match(search, /Second content/);
  assert.match(search, /Hidden until opened/);
  assert.match(renderMarkdown('!!! note\n\n    Text\n'), /reading-callout-note/);
  assert.match(renderMarkdown('```text\n!!! note\n```'), /!!! note/);
  await writeFile(resolve(project, 'docs/index.md'), '# Home\n\n!!! note "Outer"\n    ??? warning "Inner" {unsafe}\n        Text\n');
  await assert.rejects(buildSite(project, 'artifacts/site'), /unsupported documentation extension: admonitions/);
  await writeFile(resolve(project, 'docs/index.md'), '# Home\n\n!!! note "Outer"\n    <script>alert(1)</script>\n');
  await assert.rejects(buildSite(project, 'artifacts/site'), /unsafe markup/);
  await writeFile(resolve(project, 'docs/index.md'), '# Home\n\n<details open ontoggle="alert(1)"><summary>Open</summary>Text</details>\n');
  await assert.rejects(buildSite(project, 'artifacts/site'), /unsafe markup/);
  let nested = '# Home\n\n';
  for (let depth = 0; depth < 110; depth += 1) nested += `${' '.repeat(depth * 4)}!!! note "Nested"\n`;
  nested += `${' '.repeat(440)}deep sentinel\n`;
  await writeFile(resolve(project, 'docs/index.md'), nested);
  await assert.rejects(buildSite(project, 'artifacts/site'), /reading component nesting exceeds limit/);
  assert.throws(() => renderMarkdown(nested), /reading component nesting exceeds limit/);
});

test('definition and read-only task lists participate in site checks and search', async () => {
  const project = await fixture();
  await writeFile(resolve(project, 'docs/index.md'), '# Lists\n\nSource\n: Definition with **important** [guide](guide.md).\n\n- [x] Finished\n- [ ] Remaining\n  - [x] Nested\n\n```text\n- [x] literal\n```\n');
  await writeFile(resolve(project, 'docs/guide.md'), '# Guide\n');
  await buildSite(project, 'artifacts/site');
  await checkSite(project, 'artifacts/site');
  const page = await readFile(resolve(project, 'artifacts/site/index.html'), 'utf8');
  assert.match(page, /<dl>\s*<dt>Source<\/dt>\s*<dd>Definition with/);
  assert.match(page, /<label[^>]*><input(?=[^>]*checked)(?=[^>]*disabled)(?=[^>]*type="checkbox")[^>]*> Finished<\/label>/);
  assert.match(page, /<label[^>]*><input(?=[^>]*disabled)(?=[^>]*type="checkbox")[^>]*> Remaining<\/label>/);
  assert.match(page, /<label[^>]*><input(?=[^>]*checked)(?=[^>]*disabled)[^>]*> Nested<\/label>/);
  assert.match(page, /- \[x\] literal/);
  assert.doesNotMatch(page, /task-item-\d+/);
  const search = await readFile(resolve(project, 'artifacts/site/search-index.json'), 'utf8');
  assert.match(search, /Definition with important guide/);
  assert.match(search, /Finished Remaining/);
  const report = await inspectProject(project);
  assert.ok(report.references.some((item) => item.source === 'index.md' && item.target === 'guide.md' && item.status === 'present'));
});

test('authored inputs remain unsupported even though generated task checkboxes are inert', async () => {
  const project = await fixture();
  for (const input of ['<input type="text">', '<input type="checkbox">', '<input type="checkbox" disabled>', '<input type="checkbox" disabled onclick="alert(1)">', '<input type="checkbox" disabled name="secret">', 'Inline <input type="checkbox" disabled> text']) {
    await writeFile(resolve(project, 'docs/index.md'), `# Input\n\n${input}\n`);
    await assert.rejects(buildSite(project, 'artifacts/site'), /authored form controls are not supported/);
  }
});

test('task-list settings are isolated from other Markdown engines', () => {
  const other = new MarkdownIt().use(tasklist, { disabled: false, label: false });
  assert.doesNotMatch(other.render('- [x] Other\n'), /disabled/);
  const html = renderMarkdown('- [x] Finished\n');
  assert.match(html, /<input(?=[^>]*disabled)[^>]*>/);
  assert.match(html, /<label[^>]*><input/);
  assert.doesNotMatch(html, /task-item-\d+/);
});

test('does not render a javascript link', () => {
  assert.doesNotMatch(renderMarkdown('[unsafe](javascript:alert(1))'), /href="javascript:/i);
});

test('CLI renders an actual document', () => {
  const output = execFileSync(process.execPath, ['packages/cli/dist/index.js', 'render', 'examples/showcase/index.md'], { encoding: 'utf8' });
  assert.match(output, /<h1 id="bijux-ui">Bijux UI<\/h1>/);
});

test('the repository showcase builds and checks as a multi-page site', async () => {
  const project = await prepareShowcase();
  await buildSite(project, 'artifacts/site');
  await checkSite(project, 'artifacts/site');
  assert.match(await readFile(resolve(project, 'artifacts/site/guides/preview/index.html'), 'utf8'), /Build and preview/);
  assert.match(await readFile(resolve(project, 'artifacts/site/guides/quality/index.html'), 'utf8'), /Quality and limitations/);
});

test('CLI fails on missing arguments and input', () => {
  for (const args of [[], ['render', 'missing.md']]) {
    const result = spawnSync(process.execPath, ['packages/cli/dist/index.js', ...args], { encoding: 'utf8' });
    assert.notEqual(result.status, 0);
    assert.equal(result.stdout, '');
    assert.notEqual(result.stderr, '');
  }
});

async function fixture(): Promise<string> {
  await mkdir('artifacts/site-tests', { recursive: true });
  const project = await mkdtemp(resolve('artifacts/site-tests/project-'));
  await mkdir(resolve(project, 'docs'));
  await writeFile(resolve(project, 'docs/index.md'), '# Example\n');
  return project;
}

test('preview serves a verified subpath on loopback and refuses stale or unsafe output', async () => {
  const project = await fixture();
  await writeFile(resolve(project, 'bijux.toml'), '[docs]\nbase_path = "/preview/"\n');
  const video = Buffer.from('000000186674797069736f6d0000000069736f6d69736f32', 'hex');
  await writeFile(resolve(project, 'docs/clip.mp4'), video);
  await buildSite(project, 'artifacts/site');
  const child = spawn(process.execPath, ['packages/cli/dist/index.js', 'preview', '--project', project, '--site', 'artifacts/site'], { stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (data: string) => { stderr += data; });
  try {
    const address = await new Promise<string>((done, fail) => {
      const timer = setTimeout(() => fail(new Error('preview did not start')), 15_000);
      let output = '';
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (data: string) => {
        output += data;
        const match = /^Preview (http:\/\/127\.0\.0\.1:\d+\/preview\/)\n/.exec(output);
        if (match?.[1]) { clearTimeout(timer); done(match[1]); }
      });
      child.once('error', (error) => { clearTimeout(timer); fail(error); });
      child.once('exit', () => { clearTimeout(timer); fail(new Error(`preview exited: ${stderr}`)); });
    });
    const page = await fetch(address);
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-type') ?? '', /text\/html/);
    assert.match(await page.text(), /<h1 id="example">Example<\/h1>/);
    assert.equal((await fetch(address, { method: 'HEAD' })).status, 200);
    const range = await fetch(`${address}clip.mp4`, { headers: { Range: 'bytes=4-7' } });
    assert.equal(range.status, 206);
    assert.deepEqual(Buffer.from(await range.arrayBuffer()), video.subarray(4, 8));
    assert.equal((await fetch(`${address}clip.mp4`, { headers: { Range: 'bytes=999-' } })).status, 416);
    assert.equal((await fetch(`${address}%2Fetc`)).status, 404);
    assert.equal((await fetch(address, { method: 'POST' })).status, 405);
    const index = resolve(project, 'artifacts/site/index.html');
    const original = await readFile(index);
    await writeFile(index, '<script>unexpected()</script>');
    assert.equal((await fetch(address)).status, 404);
    await writeFile(index, original);
    assert.equal((await fetch(address)).status, 200);
    await writeFile(resolve(project, 'artifacts/site/injected.html'), '<script>unexpected()</script>');
    assert.equal((await fetch(`${address}injected.html`)).status, 404);
    await rm(resolve(project, 'artifacts/site/injected.html'));
    await symlink(resolve(project, 'docs/index.md'), resolve(project, 'artifacts/site/leak.html'));
    assert.equal((await fetch(`${address}leak.html`)).status, 404);
    await rm(resolve(project, 'artifacts/site/leak.html'));
  } finally {
    if (child.exitCode === null && child.signalCode === null) { child.kill('SIGTERM'); await once(child, 'exit'); }
  }
  await writeFile(resolve(project, 'docs/index.md'), '# Changed\n');
  const stale = spawnSync(process.execPath, ['packages/cli/dist/index.js', 'preview', '--project', project, '--site', 'artifacts/site'], { encoding: 'utf8', timeout: 15_000 });
  assert.notEqual(stale.status, null);
  assert.notEqual(stale.status, 0);
  assert.match(stale.stderr, /stale/);
});

test('diagnostic preview keeps omissions visible and creates no build receipt', async () => {
  const project = await fixture();
  await writeFile(resolve(project, 'docs/index.md'), '# Supported\n');
  await writeFile(resolve(project, 'docs/unsupported.md'), '!!! note {unsafe}\n    Unsupported\n');
  await writeFile(resolve(project, 'docs/asset.bin'), 'unknown');
  const result = await diagnosticPreview(project);
  assert.deepEqual(result.rendered, ['index.md']);
  assert.match(result.pages.get('/') ?? '', /Diagnostic preview — incomplete and not publishable/);
  assert.match(result.pages.get('/') ?? '', /unsupported\.md — not rendered/);
  assert.match(result.pages.get('/') ?? '', /asset\.bin — not rendered/);
  assert.match(result.pages.get('/pages/') ?? '', /<h1 id="supported">Supported<\/h1>/);
  assert.equal(result.pages.has('/pages/unsupported/'), false);
  await mkdir(resolve(project, 'artifacts'));
  await assert.rejects(checkSite(project, 'artifacts/site'));
});

test('diagnostic preview reports when its rendered page limit is reached', async () => {
  const project = await fixture();
  for (let index = 0; index < 200; index += 1) {
    await writeFile(resolve(project, `docs/page-${index}.md`), `# Page ${index}\n`);
  }
  const result = await diagnosticPreview(project);
  assert.equal(result.rendered.length, 200);
  assert.ok(result.report.diagnostics.some((item) => item.code === 'PREVIEW_LIMIT'));
  assert.match(result.pages.get('/') ?? '', /1 input omitted/);
});

test('diagnostic preview links only rendered pages and verified passive images', async () => {
  const project = await fixture();
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
  await writeFile(resolve(project, 'docs/index.md'), '# Home\n\n[Guide](guide.md) [Guide heading](guide.md#guide) [Missing heading](guide.md#absent) [Omitted](omitted.md) [Hidden](.hidden.md) [Missing anchor](#absent) ![Pixel](pixel.png) ![Invalid](invalid.png) ![Hidden image](.hidden.png) Note[^1].\n\n[^1]: A footnote.\n');
  await writeFile(resolve(project, 'docs/guide.md'), '# Guide\n\n[Home](index.md) <a href="index.md">HTML home</a>\n');
  await writeFile(resolve(project, 'docs/omitted.md'), '!!! note {unsafe}\n    Unsupported\n');
  await writeFile(resolve(project, 'docs/pixel.png'), png);
  await writeFile(resolve(project, 'docs/.hidden.png'), png);
  await writeFile(resolve(project, 'docs/.hidden.md'), '# Hidden\n');
  await writeFile(resolve(project, 'docs/invalid.png'), 'not a PNG');
  const result = await diagnosticPreview(project);
  const home = result.pages.get('/pages/') ?? '';
  assert.match(home, /href="\/pages\/guide\/"/);
  assert.match(home, /href="\/pages\/guide\/#guide"/);
  assert.doesNotMatch(home, /href="omitted\.md"/);
  assert.doesNotMatch(home, /href="[^"]*#absent"/);
  assert.match(home, /href="#fn1"/);
  assert.match(home, /href="#fnref1"/);
  assert.match(home, /src="\/assets\/pixel\.png"/);
  assert.doesNotMatch(result.pages.get('/pages/guide/') ?? '', /href="\/pages\/"/);
  assert.doesNotMatch(home, /src="invalid\.png"/);
  assert.deepEqual(result.assets.get('/assets/pixel.png'), png);
  assert.equal(result.assets.has('/assets/invalid.png'), false);
  assert.equal(result.assets.has('/assets/.hidden.png'), false);
  assert.equal(result.pages.has('/pages/.hidden/'), false);
  assert.ok(result.report.diagnostics.some((item) => item.code === 'PREVIEW_ASSET_INVALID'));
  assert.match(result.pages.get('/') ?? '', /invalid\.png — not rendered/);
});

test('diagnostic preview exposes diagram source without weakening strict builds', async () => {
  const project = await fixture();
  const diagram = '# Diagram\n\n```mermaid\nsequenceDiagram\n  participant A\n  A->>A: <script>bad()</script>\n```\n';
  await writeFile(resolve(project, 'docs/index.md'), diagram);
  await writeFile(resolve(project, 'docs/mixed.md'), `${diagram}\n!!! note {unsafe}\n    Unsupported extension\n`);
  const result = await diagnosticPreview(project);
  assert.deepEqual(result.rendered, ['index.md']);
  const home = result.pages.get('/pages/') ?? '';
  assert.match(home, /Diagram source only/);
  assert.match(home, /sequenceDiagram/);
  assert.match(home, /&lt;script&gt;bad\(\)&lt;\/script&gt;/);
  assert.doesNotMatch(home, /<script>/);
  assert.ok(result.report.diagnostics.some((item) => item.path === 'index.md' && item.message.includes('diagram exceeds limits')));
  await assert.rejects(buildSite(project, 'artifacts/site'), /diagram exceeds limits/);
});

test('diagnostic preview preserves observed navigation without admitting missing targets', async () => {
  const project = await fixture();
  await writeFile(resolve(project, 'docs/index.md'), '# Home\n');
  await writeFile(resolve(project, 'docs/guide.md'), '# Guide\n\n## Details\n');
  await writeFile(resolve(project, 'mkdocs.yml'), 'nav:\n  - Basics:\n      - Welcome: index.md\n      - Guide: guide.md#details\n      - Missing: missing.md\n      - Unknown heading: guide.md#absent\n');
  const result = await diagnosticPreview(project);
  const home = result.pages.get('/pages/') ?? '';
  assert.match(home, /aria-label="Observed documentation navigation"/);
  assert.match(home, /<span>Basics<\/span>/);
  assert.match(home, /href="\/pages\/" aria-current="page">Welcome/);
  assert.match(home, /href="\/pages\/guide\/#details">Guide/);
  assert.match(home, /aria-disabled="true"[^>]*>(?:<span lang="">)?Missing/);
  assert.match(home, /aria-disabled="true"[^>]*>(?:<span lang="">)?Unknown heading/);
  assert.doesNotMatch(home, /href="[^"]*#absent"/);
  assert.equal(result.report.navigationTree.length, 1);
  await assert.rejects(checkSite(project, 'artifacts/site'));
});

test('diagnostic preview refuses unrepresentable navigation and escapes labels', async () => {
  const project = await fixture();
  await writeFile(resolve(project, 'mkdocs.yml'), "nav:\n  - '<script>': index.md\n");
  const safe = await diagnosticPreview(project);
  const home = safe.pages.get('/pages/') ?? '';
  assert.match(home, /&lt;script&gt;/);
  assert.doesNotMatch(home, /<script>/);
  await writeFile(resolve(project, 'mkdocs.yml'), 'nav:\n  - index.md\n');
  const unsupported = await diagnosticPreview(project);
  assert.match(unsupported.pages.get('/pages/') ?? '', /navigation cannot be represented safely/);
});

test('inspection inventories independent failures without treating fenced examples as extensions', async () => {
  const project = await fixture();
  await writeFile(resolve(project, 'docs/index.md'), '# Example\n\n```text\n!!! note\n```\n');
  await writeFile(resolve(project, 'docs/admonition.md'), '---\ntitle: Example\n---\n\n!!! note {unsafe}\n    Explanation\n\n=== "Tab" {unsafe}\n    Text\n');
  await writeFile(resolve(project, 'docs/invalid.md'), '---\ntitle: [\n---\n');
  await writeFile(resolve(project, 'docs/file.bin'), 'unknown');
  await writeFile(resolve(project, 'docs/guide.md'), '# Guide\n');
  await mkdir(resolve(project, 'docs/guide'));
  await writeFile(resolve(project, 'docs/guide/index.md'), '# Guide\n');
  await writeFile(resolve(project, 'mkdocs.yml'), 'site_name: Example\n');
  const first = await inspectProject(project);
  assert.deepEqual(await inspectProject(project), first);
  assert.deepEqual(first.inputs.map((input) => input.path), ['admonition.md', 'file.bin', 'guide.md', 'guide/index.md', 'index.md', 'invalid.md']);
  assert.ok(first.diagnostics.some((item) => item.code === 'CONFIG_UNSUPPORTED'));
  assert.ok(first.diagnostics.some((item) => item.code === 'DOCUMENT_SYNTAX' && item.path === 'admonition.md' && item.line === 5));
  assert.ok(first.diagnostics.some((item) => item.code === 'DOCUMENT_SYNTAX' && item.path === 'admonition.md' && item.line === 8));
  assert.ok(first.diagnostics.some((item) => item.code === 'DOCUMENT_METADATA' && item.path === 'invalid.md'));
  assert.ok(first.diagnostics.some((item) => item.code === 'INPUT_UNRESOLVED' && item.path === 'file.bin'));
  assert.ok(first.diagnostics.some((item) => item.code === 'DOCUMENT_ROUTE_COLLISION'));
  assert.ok(!first.diagnostics.some((item) => item.path === 'index.md'));
  const cli = spawnSync(process.execPath, ['packages/cli/dist/index.js', 'inspect', '--project', project, '--source', 'docs'], { encoding: 'utf8' });
  assert.equal(cli.status, 1);
  assert.deepEqual(JSON.parse(cli.stdout), first);
  assert.match(cli.stderr, /No site was built/);
  await writeFile(resolve(project, 'docs/index.md'), '# Changed\n');
  assert.notEqual((await inspectProject(project)).fingerprint, first.fingerprint);
  await writeFile(resolve(project, 'docs/index.md'), '# Example\n\n```text\n!!! note\n```\n');
  await writeFile(resolve(project, 'mkdocs.yml'), 'site_name: Changed\n');
  assert.notEqual((await inspectProject(project)).fingerprint, first.fingerprint);
  await symlink('index.md', resolve(project, 'docs/link.md'));
  const withLink = await inspectProject(project);
  assert.ok(withLink.diagnostics.some((item) => item.code === 'SOURCE_SYMLINK' && item.path === 'link.md'));
  await rm(resolve(project, 'docs/link.md'));
  await symlink('invalid.md', resolve(project, 'docs/link.md'));
  assert.notEqual((await inspectProject(project)).fingerprint, withLink.fingerprint);
  await assert.rejects(inspectProject(project, '../outside'), /without traversal/);
});

test('reference inspection binds results to a clean requested revision', async () => {
  const project = await fixture();
  const git = (...args: string[]): string => execFileSync('git', ['-C', project, ...args], { encoding: 'utf8' }).trim();
  git('init', '-q');
  git('add', 'docs/index.md');
  git('-c', 'user.name=Example', '-c', 'user.email=example@example.invalid', 'commit', '-qm', 'fixture');
  const revision = git('rev-parse', 'HEAD');
  const run = (head: string) => spawnSync(process.execPath, ['tooling/inspect-corpus.ts', project, head, 'docs'], { encoding: 'utf8' });
  const valid = run(revision);
  assert.equal(valid.status, 1, valid.stderr);
  assert.equal((JSON.parse(valid.stdout) as { revision: string }).revision, revision);
  assert.notEqual(run('0'.repeat(40)).status, 0);
  await writeFile(resolve(project, 'docs/index.md'), '# Modified\n');
  assert.notEqual(run(revision).status, 0);
});

test('inspection classifies source references without claiming publication admission', async () => {
  const project = await fixture();
  await mkdir(resolve(project, 'docs/guide'));
  await writeFile(resolve(project, 'docs/guide/index.md'), '# Guide\n');
  await writeFile(resolve(project, 'docs/private.md'), '# Private\n');
  await writeFile(resolve(project, 'docs/unknown.pdf'), 'not admitted');
  await writeFile(resolve(project, 'mkdocs.yml'), 'exclude_docs: |\n  /private.md\n');
  await writeFile(resolve(project, 'docs/index.md'), '# Home\n\n[Guide](guide/) [Missing](missing.md) [Private](private.md) [File](unknown.pdf) [External](https://example.org) [Root](/guide/) [Anchor](#home) [Route](generated)\n');
  const result = await inspectProject(project);
  assert.deepEqual(result.references.map(({ target, status }) => [target, status]), [
    ['guide/index.md', 'present'], ['missing.md', 'missing'], ['private.md', 'excluded'],
    ['unknown.pdf', 'unresolved'], [null, 'external'], [null, 'unresolved'], ['index.md', 'present'], ['generated', 'unresolved'],
  ]);
  assert.ok(result.diagnostics.some((item) => item.code === 'REFERENCE_MISSING' && item.path === 'index.md' && item.line === 3));
  assert.ok(result.diagnostics.some((item) => item.code === 'REFERENCE_EXCLUDED' && item.path === 'index.md' && item.line === 3));
  assert.deepEqual((await inspectProject(project)).references, result.references);
  await writeFile(resolve(project, 'docs/guide.md'), '# Other guide\n');
  const ambiguous = (await inspectProject(project)).references.find((reference) => reference.destination === 'guide/');
  assert.equal(ambiguous?.status, 'unresolved');
  await rm(resolve(project, 'docs/guide/index.md'));
  const flat = (await inspectProject(project)).references.find((reference) => reference.destination === 'guide/');
  assert.equal(flat?.target, 'guide/index.md');
  assert.equal(flat?.status, 'missing');
});

test('inspection graph records candidate routes, collisions and observed resource use', async () => {
  const project = await fixture();
  const png = Buffer.from('89504e470d0a1a0a', 'hex');
  await writeFile(resolve(project, 'docs/index.md'), '# Home\n\n![Dot](dot.png) [Download](dot.png) [Guide](guide.md)\n');
  await writeFile(resolve(project, 'docs/guide.md'), '# Guide\n');
  await writeFile(resolve(project, 'docs/dot.png'), png);
  const plan = await planSite(project);
  const initial = await inspectProject(project);
  assert.equal(initial.graph.publicationScope, 'unresolved');
  assert.equal(initial.graph.referenceCoverage, 'observed-only');
  assert.deepEqual(initial.graph.routes.map(({ source, output }) => [source, output]), plan.pages.map(({ source, output }) => [source, output]));
  assert.ok(initial.graph.routes.every((route) => route.status === 'candidate' && route.parsed));
  const image = initial.graph.resources.find((item) => item.path === 'dot.png');
  assert.equal(image?.observedReferences, 2);
  assert.deepEqual(image?.observedFrom, ['index.md']);
  await mkdir(resolve(project, 'docs/guide'));
  await writeFile(resolve(project, 'docs/guide/index.md'), '# Other guide\n');
  await writeFile(resolve(project, 'docs/.hidden.md'), '# Hidden\n');
  await writeFile(resolve(project, 'docs/odd.name.md'), '# Odd\n');
  await writeFile(resolve(project, 'docs/private.md'), '# Private\n');
  await writeFile(resolve(project, 'mkdocs.yml'), 'exclude_docs: |\n  /private.md\n');
  const graph = (await inspectProject(project)).graph;
  assert.deepEqual(graph.routes.filter((route) => route.status === 'collision').map((route) => route.source), ['guide.md', 'guide/index.md']);
  assert.equal(graph.routes.find((route) => route.source === '.hidden.md')?.status, 'hidden');
  assert.equal(graph.routes.find((route) => route.source === 'odd.name.md')?.status, 'unsupported-path');
  assert.equal(graph.routes.find((route) => route.source === 'private.md')?.status, 'excluded');
});

test('corpus comparison requires identical pinned inputs and records changes with multiplicity', async () => {
  const project = await fixture();
  const inspection = await inspectProject(project);
  const revision = 'a'.repeat(40);
  const before = resolve(project, 'artifacts/before.json');
  const after = resolve(project, 'artifacts/after.json');
  await mkdir(resolve(project, 'artifacts'), { recursive: true });
  await writeFile(before, JSON.stringify({ revision, inspection }));
  await writeFile(after, JSON.stringify({ revision, inspection }));
  const compare = () => spawnSync(process.execPath, ['tooling/compare-corpus.ts', before, after], { encoding: 'utf8' });
  const identical = compare();
  assert.equal(identical.status, 0, identical.stderr);
  assert.deepEqual(JSON.parse(identical.stdout).diagnostics, []);
  assert.deepEqual(JSON.parse(identical.stdout).graph, { routes: [], resources: [] });
  const diagnostic = { code: 'EXAMPLE', path: 'index.md', line: 1, message: 'example' };
  await writeFile(after, JSON.stringify({ revision, inspection: { ...inspection, diagnostics: [...inspection.diagnostics, diagnostic, diagnostic] } }));
  const changed = compare();
  assert.equal(changed.status, 0, changed.stderr);
  assert.equal(JSON.parse(changed.stdout).diagnostics[0].after, 2);
  const routes = inspection.graph.routes.map((route, index) => index === 0 ? { ...route, status: 'collision' } : route);
  await writeFile(after, JSON.stringify({ revision, inspection: { ...inspection, graph: { ...inspection.graph, routes } } }));
  const graphChange = compare();
  assert.equal(graphChange.status, 0, graphChange.stderr);
  assert.equal(JSON.parse(graphChange.stdout).graph.routes.length, 2);
  const { graph: _graph, ...olderInspection } = inspection;
  await writeFile(after, JSON.stringify({ revision, inspection: olderInspection }));
  assert.equal(JSON.parse(compare().stdout).graph, null);
  await writeFile(after, JSON.stringify({ revision, inspection: { ...inspection, graph: { ...inspection.graph, resources: [{}] } } }));
  assert.notEqual(compare().status, 0);
  await writeFile(after, JSON.stringify({ revision, inspection: { ...inspection, fingerprint: '0'.repeat(64) } }));
  assert.notEqual(compare().status, 0);
  await writeFile(after, JSON.stringify({ revision, inspection: { ...inspection, references: [{}] } }));
  assert.notEqual(compare().status, 0);
});

test('inspection and build share syntax admission while keeping markup failures visible', async () => {
  const project = await fixture();
  await writeFile(resolve(project, 'docs/index.md'), '---\ntitle: Example\nreview_scope: Source audit\n---\n# Example\n\n!!! note {unsafe}\n    Text\n\n<script>alert(1)</script>\n');
  const report = await inspectProject(project);
  assert.ok(report.diagnostics.some((item) => item.code === 'DOCUMENT_SYNTAX' && item.line === 7));
  assert.ok(report.diagnostics.some((item) => item.code === 'DOCUMENT_MARKUP'));
  await assert.rejects(buildSite(project, 'artifacts/site'), /unsupported documentation extension: admonitions/);
});

test('compiled inspection preserves heading identities, source lines and Markdown references', async () => {
  const project = await fixture();
  await writeFile(resolve(project, 'docs/index.md'), '---\ntitle: Record\nreview_scope: Source audit\n---\n# Record\n\n## Repeat\n\n[Next](next.md) and ![Image](image.png)\n\n```text\n[not a link](ignored.md)\n```\n\n## Repeat\n');
  const report = await inspectProject(project);
  const document = report.documents.find((item) => item.path === 'index.md');
  assert.ok(document);
  assert.equal(document.metadata.review_scope, 'Source audit');
  assert.deepEqual(document.headings.map((item) => [item.id, item.line]), [['record', 5], ['repeat', 7], ['repeat-1', 15]]);
  assert.deepEqual(document.references.map((item) => [item.kind, item.destination, item.line]), [['link', 'next.md', 9], ['image', 'image.png', 9]]);
  assert.ok(document.blocks.some((item) => item.kind === 'code' && item.line === 11 && item.endLine === 13));
});

test('compiled inspection distinguishes authored HTML resources from Markdown and code', async () => {
  const project = await fixture();
  await writeFile(resolve(project, 'docs/index.md'), '---\ntitle: Media\n---\n# Media\n\n[Guide](guide.md) and <a href="inline.md">inline</a>.\n\n<video src="movie.mp4" poster="poster.png" controls>\n<track src="captions.vtt" kind="captions">\n</video>\n\n```html\n<img src="ignored.png">\n```\n');
  const document = (await inspectProject(project)).documents.find((item) => item.path === 'index.md');
  assert.ok(document);
  assert.deepEqual(document.references.map((item) => [item.kind, item.destination, item.line, item.origin]), [
    ['link', 'guide.md', 6, 'markdown'], ['link', 'inline.md', null, 'html'],
    ['media', 'movie.mp4', 8, 'html'], ['image', 'poster.png', 8, 'html'], ['caption', 'captions.vtt', 9, 'html'],
  ]);
});

test('HTML diagnostics distinguish prose syntax from class names and literal code', async () => {
  const project = await fixture();
  await writeFile(resolve(project, 'docs/index.md'), '# Home\n\n<section class="bijux-hero__eyebrow" title="`literal`">\n<p>Intro text</p>\n<pre><code>**literal** [text](example)</code></pre>\n</section>\n');
  const report = await inspectProject(project);
  assert.ok(!report.diagnostics.some((item) => item.message.includes('Markdown inside HTML')));
  await buildSite(project, 'artifacts/site');
  const html = await readFile(resolve(project, 'artifacts/site/index.html'), 'utf8');
  assert.match(html, /bijux-hero__eyebrow/);
  assert.match(html, /\*\*literal\*\*/);
  await writeFile(resolve(project, 'docs/index.md'), '# Home\n\n<div>**real emphasis** and [link](guide.md)</div>\n');
  assert.ok((await inspectProject(project)).diagnostics.some((item) => item.message.includes('Markdown inside HTML')));
  await assert.rejects(buildSite(project, 'artifacts/unsupported'), /Markdown inside HTML/);
  await writeFile(resolve(project, 'docs/index.md'), '# Home\n\n<div markdown="1">Plain for now</div>\n');
  await assert.rejects(buildSite(project, 'artifacts/unsupported-attribute'), /Markdown inside HTML/);
  await writeFile(resolve(project, 'docs/index.md'), '# Home\n\n<div onclick="alert(1)">Unsafe</div>\n');
  await assert.rejects(buildSite(project, 'artifacts/unsafe'), /unsafe markup/);
});

test('references in multiline Markdown do not claim an unverified source line', async () => {
  const project = await fixture();
  await writeFile(resolve(project, 'docs/index.md'), '# Home\n\nA paragraph with a\n[link](guide.md) on another line.\n');
  const document = (await inspectProject(project)).documents.find((item) => item.path === 'index.md');
  assert.ok(document);
  assert.deepEqual(document.references, [{ kind: 'link', destination: 'guide.md', line: null, origin: 'markdown' }]);
});

test('inspection records literal legacy exclusions without guessing unsupported patterns', async () => {
  const project = await fixture();
  await mkdir(resolve(project, 'docs/overrides'));
  await writeFile(resolve(project, 'docs/overrides/template.html'), '<main>Template</main>');
  await writeFile(resolve(project, 'docs/overrides/hidden.md'), '# Hidden\n');
  await writeFile(resolve(project, 'docs/notes.bin'), 'other');
  await writeFile(resolve(project, 'mkdocs.yml'), 'exclude_docs: |\n  /overrides/\nnav:\n  - Home: index.md\n  - Missing: missing.md\n  - Hidden: overrides/hidden.md\n  - External: https://example.invalid/\n');
  const known = await inspectProject(project);
  assert.equal(known.inputs.find((item) => item.path === 'overrides/template.html')?.scope, 'legacy-excluded');
  assert.deepEqual(known.navigation.map((item) => item.status), ['found', 'missing', 'excluded', 'external']);
  assert.ok(known.diagnostics.some((item) => item.code === 'NAVIGATION_MISSING'));
  assert.ok(known.diagnostics.some((item) => item.code === 'NAVIGATION_EXCLUDED'));
  assert.ok(!known.diagnostics.some((item) => item.code === 'INPUT_UNRESOLVED' && item.path === 'overrides/template.html'));
  assert.ok(known.diagnostics.some((item) => item.code === 'PUBLICATION_SCOPE_UNRESOLVED'));
  await writeFile(resolve(project, 'mkdocs.yml'), 'exclude_docs: |\n  /overrides/\n  !/overrides/**\n');
  const unknown = await inspectProject(project);
  assert.equal(unknown.inputs.find((item) => item.path === 'overrides/template.html')?.scope, 'unresolved');
  assert.ok(unknown.diagnostics.some((item) => item.code === 'EXCLUDE_PATTERN_UNSUPPORTED'));
  assert.ok(unknown.diagnostics.some((item) => item.code === 'INPUT_UNRESOLVED' && item.path === 'overrides/template.html'));
  await mkdir(resolve(project, 'other/overrides'), { recursive: true });
  await writeFile(resolve(project, 'other/index.md'), '# Other\n');
  await writeFile(resolve(project, 'other/overrides/template.html'), 'Other source');
  await writeFile(resolve(project, 'mkdocs.yml'), 'docs_dir: docs\nexclude_docs: |\n  /overrides/\n');
  const differentSource = await inspectProject(project, 'other');
  assert.equal(differentSource.inputs.find((item) => item.path === 'overrides/template.html')?.scope, 'unresolved');
  assert.ok(differentSource.diagnostics.some((item) => item.code === 'LEGACY_SCOPE_UNAVAILABLE'));
});

test('inspection reports redirect targets and route collisions without publishing redirects', async () => {
  const project = await fixture();
  await mkdir(resolve(project, 'docs/hidden'));
  await writeFile(resolve(project, 'docs/hidden/index.md'), '# Hidden\n');
  await writeFile(resolve(project, 'mkdocs.yml'), 'exclude_docs: |\n  /hidden/\nplugins:\n  - redirects:\n      redirect_maps:\n        old.md: index.md\n        missing.md: nowhere.md\n        hidden-old.md: hidden/index.md\n        index.md: index.md\n        ../escape.md: index.md\n');
  const report = await inspectProject(project);
  assert.deepEqual(report.redirects.map((item) => item.status), ['found', 'missing', 'excluded', 'collision', 'unresolved']);
  assert.deepEqual(report.diagnostics.filter((item) => item.code.startsWith('REDIRECT_')).map((item) => item.code).sort(),
    ['REDIRECT_COLLISION', 'REDIRECT_EXCLUDED', 'REDIRECT_MISSING', 'REDIRECT_UNRESOLVED']);
  await assert.rejects(buildSite(project, 'artifacts/site'), /MkDocs configuration.*not supported/);
});

test('legacy analysis merges inherited data without executing tags or modifying files', async () => {
  const project = await fixture();
  const shared = 'site_name: Parent\nextra:\n  group:\n    retained: yes\n    changed: old\n  other:\n    retained: yes\nplugins: [search, autorefs]\n';
  const child = 'INHERIT: mkdocs.shared.yml\nsite_name: Child\ndocs_dir: docs\nextra:\n  group:\n    changed: new\n  other: {}\nplugins: [redirects]\nsite_url: !ENV [SITE_URL, https://example.invalid/]\n';
  await writeFile(resolve(project, 'mkdocs.shared.yml'), shared);
  await writeFile(resolve(project, 'mkdocs.yml'), child);
  const report = await analyzeLegacyConfiguration(project);
  assert.deepEqual(report.proposal, { title: 'Child', source: 'docs' });
  assert.deepEqual(report.sources.map((item) => item.path), ['mkdocs.shared.yml', 'mkdocs.yml']);
  assert.equal(report.fields.find((item) => item.path === '/extra/group/retained')?.origin, 'mkdocs.shared.yml');
  assert.equal(report.fields.find((item) => item.path === '/extra/group/changed')?.value, 'new');
  assert.equal(report.fields.find((item) => item.path === '/extra/other/retained')?.origin, 'mkdocs.shared.yml');
  assert.deepEqual(report.fields.find((item) => item.path === '/plugins')?.value, ['redirects']);
  assert.deepEqual(report.fields.find((item) => item.path === '/site_url')?.value, { '$environment': ['SITE_URL', 'https://example.invalid/'] });
  assert.equal(report.ready, false);
  assert.deepEqual(await analyzeLegacyConfiguration(project), report);
  assert.equal(await readFile(resolve(project, 'mkdocs.yml'), 'utf8'), child);
  const cli = spawnSync(process.execPath, ['packages/cli/dist/index.js', 'migrate', '--dry-run', '--project', project], { encoding: 'utf8' });
  assert.equal(cli.status, 1);
  assert.deepEqual(JSON.parse(cli.stdout), report);
  await assert.rejects(buildSite(project, 'artifacts/site'), /MkDocs configuration.*not supported/);
  await writeFile(resolve(project, 'mkdocs.shared.yml'), 'INHERIT: mkdocs.yml\n');
  await assert.rejects(analyzeLegacyConfiguration(project), /cycle/);
  await writeFile(resolve(project, 'mkdocs.shared.yml'), 'bad: !!python/object/apply:os.system ["touch /tmp/never"]\n');
  await assert.rejects(analyzeLegacyConfiguration(project), /unsupported YAML tag/);
  await writeFile(resolve(project, 'mkdocs.shared.yml'), 'item: &value test\nother: *value\n');
  await assert.rejects(analyzeLegacyConfiguration(project), /aliases/);
  await writeFile(resolve(project, 'mkdocs.shared.yml'), 'same: one\nsame: two\n');
  await assert.rejects(analyzeLegacyConfiguration(project), /invalid YAML/);
  await rm(resolve(project, 'mkdocs.shared.yml'));
  await symlink('docs/index.md', resolve(project, 'mkdocs.shared.yml'));
  await assert.rejects(analyzeLegacyConfiguration(project), /without symlinks/);
});

test('legacy analysis resolves plain scalars with MkDocs YAML semantics', async () => {
  const project = await fixture();
  await writeFile(resolve(project, 'mkdocs.shared.yml'), 'extra:\n  enabled: yes\n  disabled: off\n  count: 012\n  literal: "yes"\n  single: y\n  leading: 08\n  exponent: 1e3\n  decimal_exponent: 1.2e3\n  signed_exponent: 1.2e+3\n  duration: 1:20\n');
  await writeFile(resolve(project, 'mkdocs.yml'), '%YAML 1.2\n---\nINHERIT: mkdocs.shared.yml\nsite_name: yes\nextra:\n  inherited: on\n');
  const report = await analyzeLegacyConfiguration(project);
  const values = Object.fromEntries(report.fields.map((item) => [item.path, item.value]));
  assert.equal(values['/extra/enabled'], true);
  assert.equal(values['/extra/disabled'], false);
  assert.equal(values['/extra/count'], 10);
  assert.equal(values['/extra/literal'], 'yes');
  assert.equal(values['/extra/single'], 'y');
  assert.equal(values['/extra/leading'], '08');
  assert.equal(values['/extra/exponent'], '1e3');
  assert.equal(values['/extra/decimal_exponent'], '1.2e3');
  assert.equal(values['/extra/signed_exponent'], 1200);
  assert.equal(values['/extra/duration'], 80);
  assert.equal(values['/extra/inherited'], true);
  assert.equal(values['/site_name'], true);
  assert.equal(report.proposal.title, undefined);
  assert.equal(report.ready, false);
  await writeFile(resolve(project, 'mkdocs.yml'), 'site_name: Example\nextra:\n  count: 9007199254740993\n');
  await assert.rejects(analyzeLegacyConfiguration(project), /integer precision/);
});

test('reports an executable legacy hook without executing or admitting it', async () => {
  const project = await fixture();
  const sentinel = resolve(project, 'artifacts/hook-executed');
  await mkdir(resolve(project, 'hooks'));
  await writeFile(resolve(project, 'hooks/publish.py'), `from pathlib import Path\nPath(${JSON.stringify(sentinel)}).write_text("executed")\n`);
  const legacy = 'site_name: Example\nhooks:\n  - hooks/publish.py\n';
  await writeFile(resolve(project, 'mkdocs.yml'), legacy);
  const report = await analyzeLegacyConfiguration(project);
  assert.equal(report.fields.find((field) => field.path === '/hooks')?.status, 'pending');
  assert.equal(report.ready, false);
  await assert.rejects(readFile(sentinel), /ENOENT/);
  const docs = { title: 'Example', legacy: { mode: 'native', sources: [{ path: 'mkdocs.yml', sha256: createHash('sha256').update(legacy).digest('hex') }] } };
  await writeFile(resolve(project, 'package.json'), JSON.stringify({ bijux: { docs } }));
  await assert.rejects(buildSite(project, 'artifacts/site'), /unsupported fields: \/hooks/);
  await assert.rejects(readFile(sentinel), /ENOENT/);
  await assert.rejects(readFile(resolve(project, 'artifacts/site/index.html')), /ENOENT/);
});

test('inspection fingerprints every inherited configuration source', async () => {
  const project = await fixture();
  await mkdir(resolve(project, 'config'));
  await writeFile(resolve(project, 'mkdocs.yml'), 'INHERIT: config/base.yml\n');
  await writeFile(resolve(project, 'config/base.yml'), 'INHERIT: deeper.yml\nnav:\n  - Home: index.md\n');
  await writeFile(resolve(project, 'config/deeper.yml'), 'site_name: Before\n');
  const first = await inspectProject(project);
  assert.deepEqual(first.configuration.map((item) => item.path), ['config/base.yml', 'config/deeper.yml', 'mkdocs.yml']);
  assert.equal(first.navigationTree.length, 1);
  await writeFile(resolve(project, 'config/deeper.yml'), 'site_name: After\n');
  const changed = await inspectProject(project);
  assert.notEqual(changed.fingerprint, first.fingerprint);
  assert.notEqual(changed.configuration.find((item) => item.path === 'config/deeper.yml')?.sha256,
    first.configuration.find((item) => item.path === 'config/deeper.yml')?.sha256);
  await writeFile(resolve(project, 'config/deeper.yml'), 'site_name: [\n');
  const invalid = await inspectProject(project);
  assert.ok(invalid.diagnostics.some((item) => item.code === 'LEGACY_SCOPE_UNAVAILABLE'));
  assert.ok(invalid.configuration.find((item) => item.path === 'config/deeper.yml')?.sha256);
  await writeFile(resolve(project, 'config/deeper.yml'), 'site_name: {\n');
  const changedInvalid = await inspectProject(project);
  assert.notEqual(changedInvalid.fingerprint, invalid.fingerprint);
  await rm(resolve(project, 'config/deeper.yml'));
  const missing = await inspectProject(project);
  assert.ok(missing.diagnostics.some((item) => item.code === 'LEGACY_SCOPE_UNAVAILABLE'));
  assert.equal(missing.configuration.find((item) => item.path === 'config/deeper.yml')?.sha256, null);
  assert.deepEqual(missing.navigationTree, []);
  await symlink(resolve(project, 'docs'), resolve(project, 'config/link'));
  await writeFile(resolve(project, 'config/base.yml'), 'INHERIT: link/index.md\n');
  const linked = await inspectProject(project);
  assert.equal(linked.configuration.find((item) => item.path === 'config/link/index.md')?.sha256, null);
  assert.ok(linked.diagnostics.some((item) => item.code === 'CONFIG_UNSUPPORTED'));
});

test('explicit legacy admission binds every inherited source and rejects unmapped or changed settings', async () => {
  const project = await fixture();
  await mkdir(resolve(project, 'docs/guide'));
  await writeFile(resolve(project, 'docs/guide/index.md'), '# Guide\n');
  const parent = 'site_name: Mapped\ndocs_dir: docs\n';
  const child = 'INHERIT: mkdocs.shared.yml\nnav:\n  - Guide: guide/index.md\n';
  await writeFile(resolve(project, 'mkdocs.shared.yml'), parent);
  await writeFile(resolve(project, 'mkdocs.yml'), child);
  const hash = (value: string): string => createHash('sha256').update(value).digest('hex');
  const config = { title: 'Mapped', source: 'docs', navigation: [{ label: 'Guide', page: 'guide/index.md' }],
    legacy: { mode: 'native', sources: [{ path: 'mkdocs.shared.yml', sha256: hash(parent) }, { path: 'mkdocs.yml', sha256: hash(child) }] } };
  const save = async (): Promise<void> => { await writeFile(resolve(project, 'package.json'), JSON.stringify({ bijux: { docs: config } })); };
  await save();
  assert.deepEqual((await analyzeLegacyConfiguration(project)).proposal.navigation, config.navigation);
  const plan = await planSite(project);
  assert.equal(plan.navigation[0]?.kind, 'page');
  assert.deepEqual(plan.legacySources, config.legacy.sources);
  await buildSite(project, 'artifacts/site');
  await checkSite(project, 'artifacts/site');
  const changed = parent + '# changed input\n';
  await writeFile(resolve(project, 'mkdocs.shared.yml'), changed);
  await assert.rejects(planSite(project), /source identities are stale/);
  await assert.rejects(checkSite(project, 'artifacts/site'), /source identities are stale/);
  config.legacy.sources[0]!.sha256 = hash(changed);
  await save();
  assert.notEqual((await planSite(project)).configurationSha256, plan.configurationSha256);
  await assert.rejects(checkSite(project, 'artifacts/site'), /stale or modified/);
  config.title = 'Different';
  await save();
  await assert.rejects(planSite(project), /title or source differs/);
  config.title = 'Mapped';
  config.navigation[0]!.page = 'index.md';
  await save();
  await assert.rejects(planSite(project), /navigation differs/);
  config.navigation[0]!.page = 'guide/index.md';
  const unsupported = child + 'plugins: [search]\n';
  await writeFile(resolve(project, 'mkdocs.yml'), unsupported);
  config.legacy.sources[1]!.sha256 = hash(unsupported);
  await save();
  await assert.rejects(planSite(project), /legacy plugins contain unsupported behavior/);
  config.legacy.mode = 'unreviewed';
  await save();
  await assert.rejects(planSite(project), /requires native mode/);
});

test('legacy navigation intent preserves hierarchy, order, redirects and origins without admitting them', async () => {
  const project = await fixture();
  await writeFile(resolve(project, 'mkdocs.shared.yml'), 'nav:\n  - Parent: old.md\nplugins: [search]\n');
  await writeFile(resolve(project, 'mkdocs.yml'), 'INHERIT: mkdocs.shared.yml\nnav:\n  - Home: index.md\n  - Guide:\n      - Start: guide/index.md\n      - https://example.invalid/\nplugins:\n  - redirects:\n      redirect_maps:\n        old.md: guide/index.md\n        previous.md: index.md\n');
  const report = await analyzeLegacyConfiguration(project);
  assert.deepEqual(report.navigationIntent, {
    navigation: { origin: 'mkdocs.yml', entries: [
      { kind: 'page', label: 'Home', destination: 'index.md' },
      { kind: 'section', label: 'Guide', children: [
        { kind: 'page', label: 'Start', destination: 'guide/index.md' },
        { kind: 'page', label: null, destination: 'https://example.invalid/' },
      ] },
    ] },
    redirects: { origin: 'mkdocs.yml', entries: [
      { source: 'old.md', destination: 'guide/index.md' },
      { source: 'previous.md', destination: 'index.md' },
    ] }, diagnostics: [],
  });
  assert.equal(report.fields.find((field) => field.path === '/nav')?.status, 'pending');
  assert.equal(report.proposal.navigation, undefined);
  assert.match(report.proposalIssues[0]?.message ?? '', /without an explicit label/);
  assert.equal(report.fields.find((field) => field.path === '/plugins')?.status, 'pending');
  assert.equal(report.ready, false);
  await writeFile(resolve(project, 'mkdocs.yml'), 'nav:\n  - Bad: [null, {A: x.md, B: y.md}]\nplugins:\n  - redirects: {redirect_maps: {old.md: null}}\n  - redirects: {redirect_maps: {other.md: new.md}}\n');
  const invalid = await analyzeLegacyConfiguration(project);
  assert.equal(invalid.navigationIntent.diagnostics.length, 4);
  assert.equal(invalid.ready, false);
  const inspection = await inspectProject(project);
  assert.equal(inspection.navigation.length, 0);
  assert.equal(inspection.diagnostics.filter((item) => item.code === 'LEGACY_INTENT_UNRESOLVED').length, 4);
  await writeFile(resolve(project, 'mkdocs.yml'), 'plugins: [redirects]\n');
  assert.match((await analyzeLegacyConfiguration(project)).navigationIntent.diagnostics[0]?.message ?? '', /no explicit maps/);
  await writeFile(resolve(project, 'mkdocs.yml'), 'plugins: {redirects: {}}\n');
  assert.match((await analyzeLegacyConfiguration(project)).navigationIntent.diagnostics[0]?.message ?? '', /ordered sequence/);
});

test('builds a site and rejects stale or altered output', async () => {
  const project = await fixture();
  await buildSite(project, 'artifacts/site');
  await checkSite(project, 'artifacts/site');
  const html = await readFile(resolve(project, 'artifacts/site/index.html'), 'utf8');
  assert.match(html, /<h1 id="example">Example<\/h1>/);
  assert.match(html, /href="#bijux-main-content">Skip to content/);
  assert.match(await readFile(resolve(project, 'artifacts/site/theme.css'), 'utf8'), /focus-visible/);
  await writeFile(resolve(project, 'docs/index.md'), '# Changed\n');
  await assert.rejects(checkSite(project, 'artifacts/site'), /stale/);
  await writeFile(resolve(project, 'docs/index.md'), '# Example\n');
  await writeFile(resolve(project, 'artifacts/site/index.html'), 'modified');
  await assert.rejects(checkSite(project, 'artifacts/site'), /modified/);
});

test('site plan shares build validation, source routes and output identities without writing a site', async () => {
  const project = await fixture();
  await writeFile(resolve(project, 'bijux.toml'), '[docs]\nbase_path = "/preview/"\n');
  await mkdir(resolve(project, 'docs/guide'));
  await writeFile(resolve(project, 'docs/index.md'), '# Home\n\n[Guide](guide/index.md#details) and [outside](https://example.invalid/).\n\n![Dot](dot.png) ![Remote](https://example.invalid/dot.png)\n');
  await writeFile(resolve(project, 'docs/dot.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'));
  await writeFile(resolve(project, 'docs/guide/index.md'), '---\ntitle: Guide\n---\n# Guide\n\n## Details\n');
  const plan = await planSite(project);
  assert.deepEqual(plan.pages.map((item) => [item.source, item.output, item.route]), [
    ['guide/index.md', 'guide/index.html', '/preview/guide/'], ['index.md', 'index.html', '/preview/'],
  ]);
  assert.deepEqual(plan.pages[0]?.headings.map((item) => [item.id, item.line]), [['guide', 4], ['details', 6]]);
  assert.equal(plan.pages[1]?.references[0]?.destination, 'guide/index.md#details');
  const links = plan.links.find((item) => item.source === 'index.md')?.references ?? [];
  assert.ok(links.some((item) => item.kind === 'page' && item.target === 'guide/index.md' && item.fragment === 'details' && item.rendered === 'guide/#details'));
  assert.ok(links.some((item) => item.kind === 'image' && item.target === 'dot.png'));
  assert.ok(links.some((item) => item.kind === 'external-link' && item.target === 'https://example.invalid/'));
  assert.ok(links.some((item) => item.kind === 'external-image' && item.target === 'https://example.invalid/dot.png'));
  assert.ok(!links.some((item) => item.original === '#bijux-main-content'));
  assert.equal(spawnSync(process.execPath, ['packages/cli/dist/index.js', 'plan', '--project', project], { encoding: 'utf8' }).status, 0);
  await assert.rejects(readFile(resolve(project, 'artifacts/site/index.html')), /ENOENT/);
  await buildSite(project, 'artifacts/site');
  for (const output of plan.outputs) {
    const data = await readFile(resolve(project, 'artifacts/site', output.path));
    assert.equal(createHash('sha256').update(data).digest('hex'), output.sha256);
  }
  await writeFile(resolve(project, 'docs/index.md'), '# Home\n\n[Missing](missing.md)\n');
  await assert.rejects(planSite(project), /missing|unsupported/i);
});

test('site planning and builds reject invalid UTF-8 instead of hashing replacement characters', async () => {
  const project = await fixture();
  const source = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('# Home\n')]);
  await writeFile(resolve(project, 'docs/index.md'), source);
  const plan = await planSite(project);
  assert.equal(plan.pages[0]?.sourceSha256, createHash('sha256').update(source).digest('hex'));
  const inspection = await inspectProject(project);
  assert.deepEqual(inspection.documents[0]?.headings, plan.pages[0]?.headings);
  assert.ok((await diagnosticPreview(project)).rendered.includes('index.md'));
  await writeFile(resolve(project, 'docs/index.md'), Buffer.from([0x23, 0x20, 0xff]));
  await assert.rejects(planSite(project), /invalid documentation UTF-8: index\.md/);
  await assert.rejects(buildSite(project, 'artifacts/site'), /invalid documentation UTF-8: index\.md/);
});

test('configured navigation preserves sections and links while leaving unlisted pages published', async () => {
  const project = await fixture();
  await mkdir(resolve(project, 'docs/guide'));
  await writeFile(resolve(project, 'docs/index.md'), '# Home\n');
  await writeFile(resolve(project, 'docs/guide/index.md'), '# Guide\n\n## Details\n');
  await writeFile(resolve(project, 'docs/unlisted.md'), '# Unlisted\n');
  const navigation = [{ label: 'Start & learn', children: [{ label: 'Details', page: 'guide/index.md#details' }, { label: 'Home', page: 'index.md' }] }];
  await writeFile(resolve(project, 'package.json'), JSON.stringify({ bijux: { docs: { base_path: '/preview/', navigation } } }));
  const plan = await planSite(project);
  assert.deepEqual(plan.navigation, [{ kind: 'section', label: 'Start & learn', children: [
    { kind: 'page', label: 'Details', source: 'guide/index.md', output: 'guide/index.html', route: '/preview/guide/#details', anchor: 'details' },
    { kind: 'page', label: 'Home', source: 'index.md', output: 'index.html', route: '/preview/', anchor: null },
  ] }]);
  assert.ok(plan.pages.some((page) => page.source === 'unlisted.md'));
  await buildSite(project, 'artifacts/site');
  const home = await readFile(resolve(project, 'artifacts/site/index.html'), 'utf8');
  assert.match(home, /aria-label="Documentation"/);
  assert.match(home, /Start &amp; learn/);
  assert.match(home, /href="guide\/#details">Details/);
  const guide = await readFile(resolve(project, 'artifacts/site/guide/index.html'), 'utf8');
  assert.match(guide, /href="\.\.\/">Home/);
  assert.match(guide, /href="\.\/#details">Details/);
  assert.match(await readFile(resolve(project, 'artifacts/site/unlisted/index.html'), 'utf8'), /Unlisted/);
  await checkSite(project, 'artifacts/site');
  await rm(resolve(project, 'package.json'));
  await writeFile(resolve(project, 'bijux.toml'), '[docs]\nnavigation = [{ label = "Details", page = "guide/index.md#details" }]\n');
  assert.equal((await planSite(project)).navigation[0]?.kind, 'page');
  await writeFile(resolve(project, 'bijux.toml'), '[docs]\nnavigation = [{ label = "Bad", page = "../outside.md" }]\n');
  await assert.rejects(planSite(project), /relative Markdown path/);
  await writeFile(resolve(project, 'bijux.toml'), '[docs]\nnavigation = [{ label = "Bad", page = "guide/index.md#missing" }]\n');
  await assert.rejects(planSite(project), /navigation heading is missing/);
  await writeFile(resolve(project, 'bijux.toml'), '[docs]\nnavigation = [{ label = "Bad", page = "missing.md" }]\n');
  await assert.rejects(planSite(project), /navigation page is missing/);
  await writeFile(resolve(project, 'bijux.toml'), '[docs]\nnavigation = [{ label = "Empty", children = [] }]\n');
  await assert.rejects(planSite(project), /section must contain entries/);
  await writeFile(resolve(project, 'bijux.toml'), '[docs]\nnavigation = [{ label = "Mixed", page = "index.md", children = [] }]\n');
  await assert.rejects(planSite(project), /exactly one page or children/);
  await rm(resolve(project, 'bijux.toml'));
  await writeFile(resolve(project, 'pyproject.toml'), '[tool.bijux.docs]\nnavigation = [{ label = "Details", page = "guide/index.md#details" }]\n');
  const pythonPlan = await planSite(project);
  await rm(resolve(project, 'pyproject.toml'));
  await writeFile(resolve(project, 'Cargo.toml'), '[package.metadata.bijux.docs]\nnavigation = [{ label = "Details", page = "guide/index.md#details" }]\n');
  const rustPlan = await planSite(project);
  assert.deepEqual(pythonPlan.navigation, rustPlan.navigation);
});

test('publication exclusions prevent files and directory contents from reaching outputs and search', async () => {
  const project = await fixture();
  await mkdir(resolve(project, 'docs/private'));
  await mkdir(resolve(project, 'docs/nested'));
  await writeFile(resolve(project, 'docs/index.md'), '# Home\n');
  await writeFile(resolve(project, 'docs/private/secret.md'), '# Secret marker\n');
  await writeFile(resolve(project, 'docs/nested/hidden.md'), '# Nested marker\n');
  await writeFile(resolve(project, 'docs/notes.md'), '# Notes marker\n');
  await writeFile(resolve(project, 'docs/hidden.png'), Buffer.from('89504e470d0a1a0a', 'hex'));
  await writeFile(resolve(project, 'docs/public.md'), '# Public marker\n');
  await writeFile(resolve(project, 'docs/.draft.md'), '# Hidden marker\n');
  await symlink('missing', resolve(project, 'docs/private/ignored-link'));
  const docs = { scope: { exclude: ['/private/', '/nested', '/notes.md', '/hidden.png', '/optional.md'] } };
  await writeFile(resolve(project, 'package.json'), JSON.stringify({ bijux: { docs } }));
  const plan = await planSite(project);
  assert.deepEqual(plan.scope.skipped, [{ path: 'hidden.png', kind: 'file' }, { path: 'nested', kind: 'directory' }, { path: 'notes.md', kind: 'file' }, { path: 'private', kind: 'directory' }]);
  assert.deepEqual(plan.scope.unobserved, ['/optional.md']);
  assert.deepEqual(plan.scope.hidden, [{ path: '.draft.md', kind: 'file' }]);
  assert.deepEqual(plan.pages.map((item) => item.source), ['index.md', 'public.md']);
  await buildSite(project, 'artifacts/site');
  await assert.rejects(readFile(resolve(project, 'artifacts/site/private/secret/index.html')), /ENOENT/);
  await assert.rejects(readFile(resolve(project, 'artifacts/site/hidden.png')), /ENOENT/);
  const index = await readFile(resolve(project, 'artifacts/site/search-index.json'), 'utf8');
  assert.match(index, /Public marker/);
  assert.doesNotMatch(index, /Secret marker|Nested marker|Notes marker|Hidden marker/);
  await writeFile(resolve(project, 'docs/private/secret.md'), '# Changed but excluded\n');
  await checkSite(project, 'artifacts/site');
  await writeFile(resolve(project, 'docs/index.md'), '# Home\n\n[Secret](private/secret.md)\n');
  await assert.rejects(planSite(project), /missing or unsupported local page/);
  docs.scope.exclude = ['/*.md'];
  await writeFile(resolve(project, 'package.json'), JSON.stringify({ bijux: { docs } }));
  await assert.rejects(planSite(project), /literal root-anchored paths/);
});

test('strict planning refuses unclassified source files unless explicitly excluded', async () => {
  const project = await fixture();
  await writeFile(resolve(project, 'docs/unclassified.bin'), 'unknown');
  await assert.rejects(planSite(project), /unsupported documentation input: unclassified\.bin/);
  await assert.rejects(buildSite(project, 'artifacts/site'), /unsupported documentation input: unclassified\.bin/);
  await writeFile(resolve(project, 'bijux.toml'), '[docs.scope]\nexclude = ["/unclassified.bin"]\n');
  const plan = await planSite(project);
  assert.deepEqual(plan.scope.skipped, [{ path: 'unclassified.bin', kind: 'file' }]);
  await buildSite(project, 'artifacts/site');
  await assert.rejects(readFile(resolve(project, 'artifacts/site/unclassified.bin')), /ENOENT/);
});

test('ordered publication scope reintroduces only declared files inside excluded trees', async () => {
  const project = await fixture();
  await mkdir(resolve(project, 'docs/private/nested'), { recursive: true });
  await writeFile(resolve(project, 'docs/private/nested/public.md'), '# Public exception\n');
  await writeFile(resolve(project, 'docs/private/nested/secret.md'), '# Hidden secret\n');
  await writeFile(resolve(project, 'docs/private/unknown.bin'), 'hidden input');
  await symlink('missing', resolve(project, 'docs/private/skipped-link'));
  const legacy = 'site_name: Scoped\nexclude_docs: |\n  /private/**\n  !/private/nested/public.md\n  !/private/missing.md\n';
  const rules = ['/private/**', '!/private/nested/public.md', '!/private/missing.md'];
  await writeFile(resolve(project, 'mkdocs.yml'), legacy);
  const docs = { title: 'Scoped', scope: { exclude: rules }, legacy: { mode: 'native', sources: [{ path: 'mkdocs.yml', sha256: createHash('sha256').update(legacy).digest('hex') }] } };
  const save = async (): Promise<void> => { await writeFile(resolve(project, 'package.json'), JSON.stringify({ bijux: { docs } })); };
  await save();
  const inspection = await inspectProject(project);
  assert.equal(inspection.inputs.find((item) => item.path === 'private/nested/public.md')?.scope, 'unresolved');
  assert.equal(inspection.inputs.find((item) => item.path === 'private/nested/secret.md')?.scope, 'legacy-excluded');
  const plan = await planSite(project);
  assert.ok(plan.pages.some((item) => item.source === 'private/nested/public.md'));
  assert.ok(!plan.pages.some((item) => item.source === 'private/nested/secret.md'));
  assert.ok(plan.scope.unobserved.includes('!/private/missing.md'));
  assert.ok(!plan.scope.unobserved.includes('!/private/nested/public.md'));
  await buildSite(project, 'artifacts/site');
  const search = await readFile(resolve(project, 'artifacts/site/search-index.json'), 'utf8');
  assert.match(search, /Public exception/);
  assert.doesNotMatch(search, /Hidden secret/);
  await assert.rejects(readFile(resolve(project, 'artifacts/site/private/nested/secret/index.html')), /ENOENT/);
  await checkSite(project, 'artifacts/site');
  await writeFile(resolve(project, 'docs/private/nested/secret.md'), '# Changed secret\n');
  await checkSite(project, 'artifacts/site');
  await writeFile(resolve(project, 'docs/private/nested/public.md'), '# Changed exception\n');
  await assert.rejects(checkSite(project, 'artifacts/site'), /stale or modified/);
  const reordered = { ...docs, scope: { exclude: ['/private/**', '!/private/nested/public.md', '/private/'] } };
  await writeFile(resolve(project, 'package.json'), JSON.stringify({ bijux: { docs: reordered } }));
  await assert.rejects(planSite(project), /cannot exclude a reincluded file/);
});

test('reintroduced paths do not permit symbolic links or unclassified files', async () => {
  const project = await fixture();
  await mkdir(resolve(project, 'docs/private'));
  await symlink('../index.md', resolve(project, 'docs/private/link.md'));
  await writeFile(resolve(project, 'bijux.toml'), '[docs.scope]\nexclude = ["/private/**", "!/private/link.md"]\n');
  await assert.rejects(planSite(project), /symlink in documentation source/);
  await writeFile(resolve(project, 'docs/private/data.bin'), 'content');
  await writeFile(resolve(project, 'bijux.toml'), '[docs.scope]\nexclude = ["/private/**", "!/private/data.bin"]\n');
  await assert.rejects(planSite(project), /unsupported documentation input/);
});

test('legacy exclusions require an exact supported native scope', async () => {
  const project = await fixture();
  await writeFile(resolve(project, 'docs/notes.md'), '# Hidden\n');
  const legacy = 'site_name: Mapped\nexclude_docs: |\n  # Local files\n  /notes.md\n';
  await writeFile(resolve(project, 'mkdocs.yml'), legacy);
  const docs = { title: 'Mapped', scope: { exclude: ['/notes.md'] }, legacy: { mode: 'native', sources: [{ path: 'mkdocs.yml', sha256: createHash('sha256').update(legacy).digest('hex') }] } };
  const save = async (): Promise<void> => { await writeFile(resolve(project, 'package.json'), JSON.stringify({ bijux: { docs } })); };
  await save();
  assert.deepEqual((await analyzeLegacyConfiguration(project)).proposal.scope, { exclude: ['/notes.md'] });
  assert.deepEqual((await planSite(project)).scope.skipped, [{ path: 'notes.md', kind: 'file' }]);
  docs.scope.exclude = [];
  await save();
  await assert.rejects(planSite(project), /legacy exclusions differ/);
  const unsupported = 'site_name: Mapped\nexclude_docs: |\n  /private/\n  !/private/**\n';
  await writeFile(resolve(project, 'mkdocs.yml'), unsupported);
  docs.legacy.sources[0]!.sha256 = createHash('sha256').update(unsupported).digest('hex');
  await save();
  await assert.rejects(planSite(project), /literal root-anchored paths/);
});

test('unanchored legacy exclusions cannot be reduced to root-only rules', async () => {
  const project = await fixture();
  await mkdir(resolve(project, 'docs/nested'));
  await writeFile(resolve(project, 'docs/badges.md'), '# Root private\n');
  await writeFile(resolve(project, 'docs/nested/badges.md'), '# Nested private\n');
  const legacy = 'site_name: Example\nexclude_docs: |\n  badges.md\n';
  await writeFile(resolve(project, 'mkdocs.yml'), legacy);
  const report = await analyzeLegacyConfiguration(project);
  assert.equal(report.proposal.scope, undefined);
  assert.ok(report.proposalIssues.some((item) => item.path === '/exclude_docs'));
  const docs = { title: 'Example', scope: { exclude: ['/badges.md'] }, legacy: { mode: 'native', sources: [{ path: 'mkdocs.yml', sha256: createHash('sha256').update(legacy).digest('hex') }] } };
  await writeFile(resolve(project, 'package.json'), JSON.stringify({ bijux: { docs } }));
  await assert.rejects(buildSite(project, 'artifacts/site'), /literal root-anchored paths/);
  await assert.rejects(readFile(resolve(project, 'artifacts/site/search-index.json')), /ENOENT/);
});

test('legacy navigation omission is not admitted as a publication exclusion', async () => {
  const project = await fixture();
  await writeFile(resolve(project, 'docs/draft.md'), '# Draft content\n');
  const legacy = 'site_name: Example\nnot_in_nav: |\n  draft.md\n';
  await writeFile(resolve(project, 'mkdocs.yml'), legacy);
  const report = await analyzeLegacyConfiguration(project);
  assert.equal(report.fields.find((field) => field.path === '/not_in_nav')?.status, 'pending');
  const docs = { title: 'Example', scope: { exclude: ['/draft.md'] }, legacy: { mode: 'native', sources: [{ path: 'mkdocs.yml', sha256: createHash('sha256').update(legacy).digest('hex') }] } };
  await writeFile(resolve(project, 'package.json'), JSON.stringify({ bijux: { docs } }));
  await assert.rejects(buildSite(project, 'artifacts/site'), /unsupported fields: \/not_in_nav/);
  await assert.rejects(readFile(resolve(project, 'artifacts/site/index.html')), /ENOENT/);
});

test('internal redirects preserve routes and reject collisions, missing targets and excluded aliases', async () => {
  const project = await fixture();
  await mkdir(resolve(project, 'docs/guide'));
  await writeFile(resolve(project, 'docs/index.md'), '# Home\n');
  await writeFile(resolve(project, 'docs/guide/index.md'), '# Guide\n\n## Details\n');
  const docs = { base_path: '/preview/', identity: { site_url: 'https://example.invalid/preview/' },
    scope: { exclude: [] as string[] }, redirects: [{ from: 'old.md', to: 'guide/index.md#details' }, { from: 'archive/index.md', to: 'index.md' }] };
  const save = async (): Promise<void> => { await writeFile(resolve(project, 'package.json'), JSON.stringify({ bijux: { docs } })); };
  await save();
  const plan = await planSite(project);
  assert.deepEqual(plan.redirects.map((item) => [item.output, item.route, item.href, item.canonicalUrl]), [
    ['old/index.html', '/preview/guide/#details', '../guide/#details', 'https://example.invalid/preview/guide/'],
    ['archive/index.html', '/preview/', '../', 'https://example.invalid/preview/'],
  ]);
  await buildSite(project, 'artifacts/site');
  const redirect = await readFile(resolve(project, 'artifacts/site/old/index.html'), 'utf8');
  assert.match(redirect, /http-equiv="refresh" content="0; url=\.\.\/guide\/#details"/);
  assert.match(redirect, /href="\.\.\/guide\/#details">Continue to the new page/);
  assert.match(redirect, /rel="canonical" href="https:\/\/example\.invalid\/preview\/guide\/"/);
  assert.doesNotMatch(await readFile(resolve(project, 'artifacts/site/search-index.json'), 'utf8'), /old\/index\.html/);
  await checkSite(project, 'artifacts/site');
  docs.redirects = [{ from: 'guide.md', to: 'index.md' }];
  await save();
  await assert.rejects(planSite(project), /redirect output collides/);
  docs.redirects = [{ from: 'old.md', to: 'index.md' }, { from: 'old/index.md', to: 'index.md' }];
  await save();
  await assert.rejects(planSite(project), /redirect output collides/);
  docs.redirects = [{ from: 'old.md', to: 'guide/index.md#missing' }];
  await save();
  await assert.rejects(planSite(project), /redirect heading is missing/);
  docs.redirects = [{ from: 'old.md', to: 'https://example.invalid/' }];
  await save();
  await assert.rejects(planSite(project), /local Markdown paths/);
  docs.redirects = [{ from: 'private/old.md', to: 'index.md' }];
  docs.scope.exclude = ['/private/'];
  await save();
  await assert.rejects(planSite(project), /redirect source is excluded/);
});

test('legacy redirect-only plugin must match the native mapping', async () => {
  const project = await fixture();
  const legacy = 'site_name: Mapped\nplugins:\n  - redirects:\n      redirect_maps:\n        old.md: index.md\n';
  await writeFile(resolve(project, 'mkdocs.yml'), legacy);
  const docs = { title: 'Mapped', redirects: [{ from: 'old.md', to: 'index.md' }], legacy: { mode: 'native', sources: [{ path: 'mkdocs.yml', sha256: createHash('sha256').update(legacy).digest('hex') }] } };
  const save = async (): Promise<void> => { await writeFile(resolve(project, 'package.json'), JSON.stringify({ bijux: { docs } })); };
  await save();
  assert.deepEqual((await analyzeLegacyConfiguration(project)).proposal.redirects, docs.redirects);
  await buildSite(project, 'artifacts/site');
  await checkSite(project, 'artifacts/site');
  docs.redirects[0]!.to = 'other.md';
  await save();
  await assert.rejects(planSite(project), /legacy redirects differ/);
});

test('site identity produces canonical and source links with validated subpaths', async () => {
  const project = await fixture();
  await mkdir(resolve(project, 'docs/guide'));
  await writeFile(resolve(project, 'docs/index.md'), '# Home\n');
  await writeFile(resolve(project, 'docs/guide/index.md'), '---\ndescription: Page description\n---\n# Guide\n');
  const docs = { base_path: '/docs/', identity: { site_url: 'https://example.invalid/docs/', description: 'Shared & clear', author: 'Bijux', repository_url: 'https://github.com/bijux/example', repository_name: 'Source & code', edit_path: 'edit/main/docs/' } };
  const save = async (): Promise<void> => { await writeFile(resolve(project, 'package.json'), JSON.stringify({ bijux: { docs } })); };
  await save();
  const plan = await planSite(project);
  const guide = plan.pages.find((item) => item.source === 'guide/index.md');
  assert.equal(guide?.canonicalUrl, 'https://example.invalid/docs/guide/');
  assert.equal(guide?.editUrl, 'https://github.com/bijux/example/edit/main/docs/guide/index.md');
  await buildSite(project, 'artifacts/site');
  const home = await readFile(resolve(project, 'artifacts/site/index.html'), 'utf8');
  assert.match(home, /rel="canonical" href="https:\/\/example\.invalid\/docs\/"/);
  assert.match(home, /name="description" content="Shared &amp; clear"/);
  assert.match(home, /name="author" content="Bijux"/);
  assert.match(home, /Source &amp; code/);
  const html = await readFile(resolve(project, 'artifacts/site/guide/index.html'), 'utf8');
  assert.match(html, /name="description" content="Page description"/);
  assert.match(html, /href="https:\/\/github\.com\/bijux\/example\/edit\/main\/docs\/guide\/index\.md"/);
  assert.doesNotMatch(await readFile(resolve(project, 'artifacts/site/search.html'), 'utf8'), /rel="canonical"/);
  docs.identity.site_url = 'https://example.invalid/wrong/';
  await save();
  await assert.rejects(planSite(project), /path must equal base_path/);
  docs.identity.site_url = 'https://user:password@example.invalid/docs/';
  await save();
  await assert.rejects(planSite(project), /without credentials/);
  docs.identity.site_url = 'https://example.invalid/docs/';
  docs.identity.edit_path = '../outside/';
  await save();
  await assert.rejects(planSite(project), /without traversal/);
  docs.identity.edit_path = 'edit/main/docs/';
  docs.identity.site_url = 'https://example.invalid/docs/?';
  await save();
  await assert.rejects(planSite(project), /without credentials, query or fragment/);
  docs.base_path = '/';
  docs.identity.site_url = 'https://example.invalid/';
  await save();
  const rootPlan = await planSite(project);
  assert.equal(rootPlan.pages.find((item) => item.source === 'index.md')?.canonicalUrl, 'https://example.invalid/');
  assert.equal(rootPlan.pages.find((item) => item.source === 'guide/index.md')?.canonicalUrl, 'https://example.invalid/guide/');
});

test('legacy identity admission binds declared environment values without executing configuration', async () => {
  const project = await fixture();
  const name = 'BIJUX_UI_TEST_SITE_URL';
  const previous = process.env[name];
  delete process.env[name];
  try {
    const legacy = 'site_name: Mapped\nsite_url: !ENV [BIJUX_UI_TEST_SITE_URL, https://example.invalid/docs/]\nsite_description: Shared\nsite_author: Bijux\nrepo_url: https://github.com/bijux/example\nrepo_name: Example\nedit_uri: edit/main/docs/\n';
    await writeFile(resolve(project, 'mkdocs.yml'), legacy);
    const docs = { title: 'Mapped', base_path: '/docs/', identity: { site_url: 'https://example.invalid/docs/', description: 'Shared', author: 'Bijux', repository_url: 'https://github.com/bijux/example', repository_name: 'Example', edit_path: 'edit/main/docs/' },
      legacy: { mode: 'native', sources: [{ path: 'mkdocs.yml', sha256: createHash('sha256').update(legacy).digest('hex') }] } };
    await writeFile(resolve(project, 'package.json'), JSON.stringify({ bijux: { docs } }));
    assert.equal((await planSite(project)).pages[0]?.canonicalUrl, 'https://example.invalid/docs/');
    process.env[name] = 'https://example.invalid/different/';
    await assert.rejects(planSite(project), /path must equal base_path|site URL differs/);
    process.env[name] = 'https://example.invalid/docs/';
    await buildSite(project, 'artifacts/site');
    await checkSite(project, 'artifacts/site');
    process.env[name] = 'https://other.invalid/docs/';
    await assert.rejects(checkSite(project, 'artifacts/site'), /site URL differs/);
  } finally {
    if (previous === undefined) delete process.env[name]; else process.env[name] = previous;
  }
});

test('legacy identity admission refuses a missing required environment value', async () => {
  const project = await fixture();
  const name = 'BIJUX_UI_TEST_REQUIRED_SITE_URL';
  const previous = process.env[name];
  delete process.env[name];
  try {
    const legacy = `site_name: Mapped\nsite_url: !ENV ${name}\n`;
    await writeFile(resolve(project, 'mkdocs.yml'), legacy);
    const docs = { title: 'Mapped', identity: { site_url: 'https://example.invalid/' },
      legacy: { mode: 'native', sources: [{ path: 'mkdocs.yml', sha256: createHash('sha256').update(legacy).digest('hex') }] } };
    await writeFile(resolve(project, 'package.json'), JSON.stringify({ bijux: { docs } }));
    await assert.rejects(buildSite(project, 'artifacts/site'), /legacy site URL is unavailable/);
    await assert.rejects(readFile(resolve(project, 'artifacts/site/index.html')), /ENOENT/);
  } finally {
    if (previous === undefined) delete process.env[name]; else process.env[name] = previous;
  }
});

test('a pinned legacy mapping binds scope, navigation, redirects and assets', async () => {
  const project = await fixture();
  const name = 'BIJUX_UI_TEST_SCOPE_SITE_URL';
  const previous = process.env[name];
  delete process.env[name];
  try {
    await mkdir(resolve(project, 'docs/private'));
    await mkdir(resolve(project, 'docs/images'));
    const image = resolve(project, 'docs/images/dot.png');
    await writeFile(image, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'));
    await writeFile(resolve(project, 'docs/index.md'), '# Home\n\n![Dot](images/dot.png)\n');
    await writeFile(resolve(project, 'docs/private/public.md'), '# Public exception\n');
    await writeFile(resolve(project, 'docs/private/secret.md'), '# Restricted marker\n');
    const parent = `site_name: Mapped\ndocs_dir: docs\nsite_url: !ENV [${name}, https://example.invalid/preview/]\nexclude_docs: |\n  /private/**\n  !/private/public.md\n`;
    const child = 'INHERIT: mkdocs.shared.yml\nnav:\n  - Home: index.md\n  - Public: private/public.md\nplugins:\n  - redirects:\n      redirect_maps:\n        old.md: private/public.md\n';
    await writeFile(resolve(project, 'mkdocs.shared.yml'), parent);
    await writeFile(resolve(project, 'mkdocs.yml'), child);
    const hash = (value: string): string => createHash('sha256').update(value).digest('hex');
    const docs = { title: 'Mapped', source: 'docs', base_path: '/preview/', identity: { site_url: 'https://example.invalid/preview/' },
      scope: { exclude: ['/private/**', '!/private/public.md'] }, navigation: [{ label: 'Home', page: 'index.md' }, { label: 'Public', page: 'private/public.md' }],
      redirects: [{ from: 'old.md', to: 'private/public.md' }],
      legacy: { mode: 'native', sources: [{ path: 'mkdocs.shared.yml', sha256: hash(parent) }, { path: 'mkdocs.yml', sha256: hash(child) }] } };
    await writeFile(resolve(project, 'package.json'), JSON.stringify({ bijux: { docs } }));
    await buildSite(project, 'artifacts/site');
    await checkSite(project, 'artifacts/site');
    assert.match(await readFile(resolve(project, 'artifacts/site/old/index.html'), 'utf8'), /private\/public\//);
    const search = await readFile(resolve(project, 'artifacts/site/search-index.json'), 'utf8');
    assert.match(search, /Public exception/);
    assert.doesNotMatch(search, /Restricted marker/);
    await assert.rejects(readFile(resolve(project, 'artifacts/site/private/secret/index.html')), /ENOENT/);
    await writeFile(resolve(project, 'mkdocs.shared.yml'), `${parent}# changed\n`);
    await assert.rejects(checkSite(project, 'artifacts/site'), /source identities are stale/);
    await writeFile(resolve(project, 'mkdocs.shared.yml'), parent);
    await checkSite(project, 'artifacts/site');
    await rm(image);
    await assert.rejects(checkSite(project, 'artifacts/site'), /missing or unsupported local image/);
  } finally {
    if (previous === undefined) delete process.env[name]; else process.env[name] = previous;
  }
});

test('a failed replacement attempt preserves output but invalidates its prior success', async () => {
  const project = await fixture();
  await buildSite(project, 'artifacts/site');
  const before = await readFile(resolve(project, 'artifacts/site/index.html'), 'utf8');
  await assert.rejects(buildSite(project, 'artifacts/site'));
  assert.equal(await readFile(resolve(project, 'artifacts/site/index.html'), 'utf8'), before);
  await assert.rejects(checkSite(project, 'artifacts/site'), /latest build failed/);
  await buildSite(project, 'artifacts/fresh');
  await checkSite(project, 'artifacts/fresh');
  assert.equal(await readFile(resolve(project, 'artifacts/site/build.json'), 'utf8'), await readFile(resolve(project, 'artifacts/fresh/build.json'), 'utf8'));
  await rm(resolve(project, 'artifacts/site'), { recursive: true });
  await buildSite(project, 'artifacts/site');
  await checkSite(project, 'artifacts/site');
});

test('concurrent and interrupted builds cannot silently certify output', async () => {
  const project = await fixture();
  const results = await Promise.allSettled([buildSite(project, 'artifacts/site'), buildSite(project, 'artifacts/site')]);
  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
  // The competing call can either meet the lock or arrive after the first build.
  try { await checkSite(project, 'artifacts/site'); } catch (error: unknown) {
    assert.match(String(error), /latest build failed/);
  }
  await buildSite(project, 'artifacts/interrupted');
  const target = resolve(await realpath(project), 'artifacts/interrupted');
  const key = createHash('sha256').update(target).digest('hex');
  const lock = resolve(project, 'artifacts/.bijux-ui-build-state', `${key}.lock`);
  await mkdir(lock);
  await assert.rejects(checkSite(project, 'artifacts/interrupted'), /in progress or requires recovery/);
  await assert.rejects(buildSite(project, 'artifacts/interrupted'), /in progress or requires recovery/);
});

test('rejects a modified stylesheet', async () => {
  const project = await fixture();
  await buildSite(project, 'artifacts/site');
  await writeFile(resolve(project, 'artifacts/site/theme.css'), 'body { display: none; }');
  await assert.rejects(checkSite(project, 'artifacts/site'), /modified/);
});

test('rejects output outside artifacts and incomplete sites', async () => {
  const project = await fixture();
  await assert.rejects(buildSite(project, 'outside'));
  await mkdir(resolve(project, 'artifacts/incomplete'), { recursive: true });
  await assert.rejects(checkSite(project, 'artifacts/incomplete'));
});

test('rejects an artifacts symlink', async () => {
  const project = await fixture();
  await symlink(resolve(project, 'docs'), resolve(project, 'artifacts'));
  await assert.rejects(buildSite(project, 'artifacts/site'), /symlink/);
});

test('reserves the build state directory and rejects a symlink there', async () => {
  const project = await fixture();
  await mkdir(resolve(project, 'artifacts'));
  await symlink(resolve(project, 'docs'), resolve(project, 'artifacts/.bijux-ui-build-state'));
  await assert.rejects(buildSite(project, 'artifacts/site'), /build state directory/);
  await assert.rejects(buildSite(project, 'artifacts/.bijux-ui-build-state/site'), /output must be inside/);
});

test('CLI builds and checks a site from its arguments', async () => {
  const project = await fixture();
  const cli = resolve('packages/cli/dist/index.js');
  for (const command of ['build', 'check']) {
    const result = spawnSync(process.execPath, [cli, command, '--project', project, command === 'build' ? '--output' : '--site', 'artifacts/site'], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
  }
  const version = execFileSync(process.execPath, [cli, '--version'], { encoding: 'utf8' });
  assert.match(version, /^bijux-ui 0\.0\.0\n$/);
});

test('validates and escapes a package title and detects configuration changes', async () => {
  const project = await fixture();
  const manifest = resolve(project, 'package.json');
  await writeFile(manifest, JSON.stringify({ bijux: { docs: { title: '<Research & docs>' } } }));
  await buildSite(project, 'artifacts/site');
  const html = await readFile(resolve(project, 'artifacts/site/index.html'), 'utf8');
  assert.match(html, /<header class="site-header">&lt;Research &amp; docs&gt;<\/header>/);
  await checkSite(project, 'artifacts/site');
  await writeFile(manifest, JSON.stringify({ bijux: { docs: { title: 'Changed' } } }));
  await assert.rejects(checkSite(project, 'artifacts/site'), /stale/);
  await writeFile(manifest, JSON.stringify({ bijux: { docs: { search: true } } }));
  await assert.rejects(buildSite(project, 'artifacts/unsupported'), /unsupported package\.json:bijux\.docs fields/);
  await writeFile(manifest, JSON.stringify({ bijux: { docs: { title: 123 } } }));
  await assert.rejects(buildSite(project, 'artifacts/invalid'), /title must be/);
});

test('validates base paths and binds them to the built site', async () => {
  const project = await fixture();
  const manifest = resolve(project, 'bijux.toml');
  await writeFile(manifest, '[docs]\nbase_path = "/preview/"\n');
  await buildSite(project, 'artifacts/site');
  await checkSite(project, 'artifacts/site');
  assert.match(await readFile(resolve(project, 'artifacts/site/index.html'), 'utf8'), /name="bijux:base-path" content="\/preview\/"/);
  await writeFile(manifest, '[docs]\nbase_path = "/other/"\n');
  await assert.rejects(checkSite(project, 'artifacts/site'), /stale/);
  for (const invalid of ['relative', '/no-trailing', '//host/', '/a/../', '/a/?q/']) {
    await writeFile(manifest, `[docs]\nbase_path = ${JSON.stringify(invalid)}\n`);
    await assert.rejects(buildSite(project, 'artifacts/invalid'), /base_path/);
  }
});

test('reads one TOML authority and rejects ambiguity and duplicate keys', async () => {
  for (const [file, section] of [
    ['pyproject.toml', 'tool.bijux.docs'],
    ['Cargo.toml', 'workspace.metadata.bijux.docs'],
    ['Cargo.toml', 'package.metadata.bijux.docs'],
    ['bijux.toml', 'docs'],
  ] as const) {
    const project = await fixture();
    await writeFile(resolve(project, file), `[${section}]\ntitle = "Research"\n`);
    await buildSite(project, 'artifacts/site');
    await checkSite(project, 'artifacts/site');
    assert.match(await readFile(resolve(project, 'artifacts/site/index.html'), 'utf8'), /<header class="site-header">Research<\/header>/);
    await writeFile(resolve(project, 'package.json'), JSON.stringify({ bijux: { docs: { title: 'Conflicting' } } }));
    await assert.rejects(buildSite(project, 'artifacts/ambiguous'), /multiple documentation authorities/);
  }
  const project = await fixture();
  await writeFile(resolve(project, 'pyproject.toml'), '[tool.bijux.docs]\ntitle = "One"\ntitle = "Two"\n');
  await assert.rejects(buildSite(project, 'artifacts/duplicate'));
  const jsonProject = await fixture();
  await writeFile(resolve(jsonProject, 'package.json'), '{"bijux":{"docs":{"title":"One","title":"Two"}}}');
  await assert.rejects(buildSite(jsonProject, 'artifacts/duplicate'), /duplicate package\.json key/);
  await writeFile(resolve(jsonProject, 'package.json'), ' '.repeat(1_048_577));
  await assert.rejects(buildSite(jsonProject, 'artifacts/oversize'), /manifest limit/);
});

test('does not silently ignore legacy MkDocs configuration', async () => {
  const project = await fixture();
  await writeFile(resolve(project, 'bijux.toml'), '[docs]\ntitle = "Example"\n');
  await buildSite(project, 'artifacts/site');
  await checkSite(project, 'artifacts/site');
  const legacy = resolve(project, 'mkdocs.yml');
  await writeFile(legacy, 'site_name: Legacy\nplugins:\n  - search\n');
  await assert.rejects(checkSite(project, 'artifacts/site'), /MkDocs configuration.*not supported/);
  await assert.rejects(buildSite(project, 'artifacts/legacy'), /MkDocs configuration.*not supported/);
  await rm(legacy);
  await writeFile(resolve(project, 'mkdocs.yaml'), 'site_name: Legacy\n');
  await assert.rejects(buildSite(project, 'artifacts/legacy-yaml'), /MkDocs configuration.*not supported/);
  await rm(resolve(project, 'mkdocs.yaml'));
  await symlink(resolve(project, 'docs/index.md'), legacy);
  await assert.rejects(buildSite(project, 'artifacts/legacy-link'), /MkDocs configuration.*not supported/);
});

test('uses a configured source and binds its identity to the receipt', async () => {
  const project = await fixture();
  await mkdir(resolve(project, 'manual'));
  await writeFile(resolve(project, 'manual/index.md'), '# Example\n');
  const manifest = resolve(project, 'pyproject.toml');
  await writeFile(manifest, '[tool.bijux.docs]\nsource = "manual"\n');
  await buildSite(project, 'artifacts/site');
  await checkSite(project, 'artifacts/site');
  await writeFile(manifest, '[tool.bijux.docs]\nsource = "docs"\n');
  await assert.rejects(checkSite(project, 'artifacts/site'), /stale/);
  for (const invalid of ['../elsewhere', '/outside', 'nested/../docs', 'C:\\outside']) {
    await writeFile(manifest, `[tool.bijux.docs]\nsource = ${JSON.stringify(invalid)}\n`);
    await assert.rejects(buildSite(project, 'artifacts/invalid'), /relative directory/);
  }
});

test('rejects a configured source resolving outside the project', async () => {
  const project = await fixture();
  const outside = await fixture();
  await symlink(resolve(outside, 'docs'), resolve(project, 'linked'));
  await writeFile(resolve(project, 'bijux.toml'), '[docs]\nsource = "linked"\n');
  await assert.rejects(buildSite(project, 'artifacts/site'), /inside the project/);
});

test('headings receive stable unique anchors', () => {
  const output = renderMarkdown('# Hello world\n\n# Hello world\n\n# Bijux main content\n');
  assert.match(output, /id="hello-world"/);
  assert.match(output, /id="hello-world-1"/);
  assert.match(output, /id="bijux-main-content-1"/);
  assert.equal(renderMarkdown('# Hello world\n'), renderMarkdown('# Hello world\n'));
});

test('renders repeated footnotes with working references and rejects conflicting ids', async () => {
  const project = await fixture();
  const file = resolve(project, 'docs/index.md');
  await writeFile(file, '# Example\n\nText[^note] and again[^note].\n\n[^note]: A note.\n');
  await buildSite(project, 'artifacts/site');
  await checkSite(project, 'artifacts/site');
  const html = await readFile(resolve(project, 'artifacts/site/index.html'), 'utf8');
  assert.match(html, /href="#fn1" id="fnref1"/);
  assert.match(html, /href="#fn1" id="fnref1:1"/);
  assert.match(html, /id="fn1" class="footnote-item"/);
  assert.match(html, /href="#fnref1:1"/);
  assert.match(html, /role="doc-noteref" aria-label="Footnote 1"/);
  assert.match(html, /role="doc-noteref" aria-label="Footnote 1, reference 2"/);
  assert.match(html, /role="doc-endnotes" aria-label="Footnotes"/);
  assert.match(html, /role="doc-backlink" aria-label="Back to reference 1"/);
  assert.match(html, /role="doc-backlink" aria-label="Back to reference 1, occurrence 2"/);
  await writeFile(file, '# fn1\n\nText[^note].\n\n[^note]: A note.\n');
  await assert.rejects(buildSite(project, 'artifacts/collision'), /duplicate id/);
  await writeFile(file, '# Example\n\nText[^note].\n\n[^note]: <script>alert(1)</script>\n');
  await assert.rejects(buildSite(project, 'artifacts/unsafe'), /unsafe markup/);
});

test('checks same-page anchors and refuses unsupported local links', async () => {
  const project = await fixture();
  const file = resolve(project, 'docs/index.md');
  await writeFile(file, '# Example\n\n# Bijux main content\n\n[Good](#example)\n');
  await buildSite(project, 'artifacts/good');
  await checkSite(project, 'artifacts/good');
  await writeFile(file, '# Example\n\n[Missing](#missing)\n');
  await assert.rejects(buildSite(project, 'artifacts/missing'), /missing anchor/);
  await writeFile(file, '# Example\n\n[Other](other.md)\n');
  await assert.rejects(buildSite(project, 'artifacts/unsupported'), /missing or unsupported local page/);
});

test('builds nested pages and resolves cross-page links and anchors', async () => {
  const project = await fixture();
  await mkdir(resolve(project, 'docs/guide'));
  await writeFile(resolve(project, 'docs/index.md'), '# Home\n\n[Guide](guide/index.md#details)\n');
  await writeFile(resolve(project, 'docs/guide/index.md'), '# Guide\n\n## Details\n\n[Home](../index.md)\n');
  await buildSite(project, 'artifacts/site');
  await checkSite(project, 'artifacts/site');
  const home = await readFile(resolve(project, 'artifacts/site/index.html'), 'utf8');
  const guide = await readFile(resolve(project, 'artifacts/site/guide/index.html'), 'utf8');
  assert.match(home, /href="guide\/#details"/);
  assert.match(guide, /href="\.\.\/"/);
  assert.match(guide, /href="\.\.\/theme\.css"/);
  assert.match(guide, /href="\.\.\/site-index\.html">All pages/);
  const index = await readFile(resolve(project, 'artifacts/site/site-index.html'), 'utf8');
  assert.match(index, /href="\.\/">Home<\/a>/);
  assert.match(index, /href="guide\/">Guide<\/a>/);
  await writeFile(resolve(project, 'docs/index.md'), '# Home\n\n[Guide](guide/index.md#missing)\n');
  await assert.rejects(buildSite(project, 'artifacts/missing-anchor'), /missing anchor/);
  await writeFile(resolve(project, 'docs/index.md'), '# Home\n\n[Guide](guide/index.md#details)\n');
  await writeFile(resolve(project, 'docs/guide/index.md'), '# Changed\n');
  await assert.rejects(checkSite(project, 'artifacts/site'), /missing anchor|stale/);
});

test('escapes page labels in the generated index', async () => {
  const project = await fixture();
  await writeFile(resolve(project, 'docs/index.md'), '---\ntitle: "<Home & notes>"\n---\n# Example\n');
  await buildSite(project, 'artifacts/site');
  const index = await readFile(resolve(project, 'artifacts/site/site-index.html'), 'utf8');
  assert.match(index, /&lt;Home &amp; notes&gt;/);
  assert.doesNotMatch(index, /<Home/);
  await checkSite(project, 'artifacts/site');
});

test('builds a local search index bound to site freshness', async () => {
  const project = await fixture();
  await writeFile(resolve(project, 'docs/index.md'), '# Home\n\nA unique pol**len** record.\n\n```html\n<script>example & more</script>\n```\n');
  await writeFile(resolve(project, 'docs/guide.md'), '# Guide\n\nAnother document.\n');
  await buildSite(project, 'artifacts/site');
  await checkSite(project, 'artifacts/site');
  const rawIndex = await readFile(resolve(project, 'artifacts/site/search-index.json'), 'utf8');
  assert.doesNotMatch(rawIndex, /[<>&]/);
  const index: unknown = JSON.parse(rawIndex);
  assert.ok(Array.isArray(index));
  assert.ok(index.some((item: unknown) => typeof item === 'object' && item !== null && 'text' in item && typeof item.text === 'string' && item.text.includes('unique pollen record')));
  assert.ok(index.some((item: unknown) => typeof item === 'object' && item !== null && 'text' in item && typeof item.text === 'string' && item.text.includes('<script>example & more</script>')));
  assert.match(await readFile(resolve(project, 'artifacts/site/search.html'), 'utf8'), /search-runtime\.js/);
  assert.match(await readFile(resolve(project, 'artifacts/site/index.html'), 'utf8'), /href="search\.html">Search/);
  await writeFile(resolve(project, 'artifacts/site/search-index.json'), '[]');
  await assert.rejects(checkSite(project, 'artifacts/site'), /modified/);
});

test('refuses colliding routes, traversal links and unexpected output', async () => {
  const project = await fixture();
  await mkdir(resolve(project, 'docs/guide'));
  await writeFile(resolve(project, 'docs/guide.md'), '# Guide\n');
  await writeFile(resolve(project, 'docs/guide/index.md'), '# Other guide\n');
  await assert.rejects(buildSite(project, 'artifacts/collision'), /duplicate documentation route/);
  const separate = await fixture();
  await writeFile(resolve(separate, 'docs/index.md'), '# Home\n\n[Outside](../outside.md)\n');
  await assert.rejects(buildSite(separate, 'artifacts/traversal'), /link leaves source/);
  await writeFile(resolve(separate, 'docs/index.md'), '# Home\n');
  await buildSite(separate, 'artifacts/site');
  await writeFile(resolve(separate, 'artifacts/site/extra.html'), 'stale');
  await assert.rejects(checkSite(separate, 'artifacts/site'), /unexpected files/);
  const linked = await fixture();
  await symlink(resolve(linked, 'docs/index.md'), resolve(linked, 'docs/linked.md'));
  await assert.rejects(buildSite(linked, 'artifacts/site'), /symlink in documentation source/);
});

test('rejects known unsupported features before creating site output', async () => {
  const project = await fixture();
  const file = resolve(project, 'docs/index.md');
  const samples = [
    ['# Example\n\n<script>alert(1)</script>\n', /unsafe markup/],
    ['# Example\n\n<span onclick="alert(1)">text</span>\n', /unsafe markup/],
    ['# Example\n\n<a href="javascript:alert(1)">text</a>\n', /unsafe markup/],
    ['# Example\n\n<a role="button">text</a>\n', /unsafe markup/],
    ['# Example\n\n<a href="https://example.org" ping="https://example.invalid/ping">text</a>\n', /unsafe markup/],
    ['# Example\n\n<a href="https://example.org" attributionsrc="https://example.invalid/attribute">text</a>\n', /unsafe markup/],
    ['# Example\n\n<link rel="prerender" href="https://example.invalid/">\n', /unsafe markup/],
    ['# Example\n\n<svg><script>alert(1)</script></svg>\n', /unsafe markup/],
    ['# Example\n\n<div>**Markdown**</div>\n', /Markdown inside HTML/],
    ['# Example\n\n=== "Python" {unsafe}\n\n    print("hello")\n', /unsupported documentation extension: content tabs/],
    ['# Example\n\n???+ note "Details" {unsafe}\n\n    Text\n', /unsupported documentation extension: admonitions/],
    ['# Example\n\n!!! warning "Caution" {unsafe}\n\n    Text\n', /unsupported documentation extension: admonitions/],
    ['# Example\n\n```mermaid\n%%{init: {"securityLevel": "loose"}}%%\ngraph TD\n```\n', /unsupported syntax or directives/],
    ['# Example\n\n```mermaid\ngraph TD\nclick A "https://example.org"\n```\n', /unsupported syntax or directives/],
    ['# Example\n\n```mermaid\ngraph TD\n' + 'A --> B\n'.repeat(501) + '```\n', /exceeds limits/],
    ['# Example\n\n' + '```mermaid\ngraph TD\nA --> B\n```\n\n'.repeat(21), /exceeds limits/],
    ['# Example\n\n```mermaid\ngraph TD\nA["<script>"] --> B\n```\n', /unsupported syntax/],
    ['# Example\n\n```mermaid\ngraph TD\nA["file/<img src=x>"] --> B\n```\n', /unsupported syntax/],
    ['# Example\n\n```mermaid\ngraph TD\nA["<br/>empty"] --> B\n```\n', /unsupported syntax/],
    ['# Example\n\n```mermaid\ngraph TD\nA["first<br/><br/>second"] --> B\n```\n', /unsupported syntax/],
    ['# Example\n\n```mermaid\ngraph TD\nA["first<br onload=alert(1)/>second"] --> B\n```\n', /unsupported syntax/],
    ['# Example\n\n```mermaid\nsequenceDiagram\nparticipant A\nA->>Missing: unknown\n```\n', /unsupported syntax/],
    ['# Example\n\n```mermaid\nsequenceDiagram\nparticipant A\nparticipant A\nA->>A: duplicate\n```\n', /unsupported syntax/],
    ['# Example\n\n```mermaid\nsequenceDiagram\nparticipant A\nA->>A: message\nparticipant B\n```\n', /unsupported syntax/],
    ['# Example\n\n```mermaid\nsequenceDiagram\nparticipant A\nA->>A: message\nclick A "https://example.org"\n```\n', /unsupported syntax/],
    ['# Example\n\n```mermaid\nstateDiagram-v2\n[*] --> A\nclick A "https://example.org"\n```\n', /unsupported syntax/],
    ['# Example\n\n```mermaid\nstateDiagram-v2\n[*] --> [*]\n```\n', /unsupported syntax/],
    ['# Example\n\n```mermaid\nstateDiagram-v2\n%%{init: {"securityLevel": "loose"}}%%\n[*] --> A\n```\n', /unsupported syntax/],
    ['# Example\n\n```mermaid\ngraph TD\nA["file/' + ('<' + 'a'.repeat(60) + '>').repeat(4) + '"] --> B\n```\n', /unsupported syntax/],
    ['# Example\n\n![Image](local.png)\n', /missing or unsupported local image/],
  ] as const;
  for (const base of ['/', '/preview/']) {
    await writeFile(resolve(project, 'bijux.toml'), `[docs]\nbase_path = "${base}"\n`);
    for (const [content, error] of samples) {
      await writeFile(file, content);
      await assert.rejects(buildSite(project, 'artifacts/site'), error);
    }
  }
  await writeFile(file, '# Example\n\n```html\n<div>example</div>\n```\n');
  await buildSite(project, 'artifacts/site');
  await checkSite(project, 'artifacts/site');
});

test('preserves extension syntax written as code or escaped text', async () => {
  const project = await fixture();
  await writeFile(resolve(project, 'docs/index.md'), '# Example\n\n`??? note`\n\n\\?\\?\\? note\n\n```text\n=== "Python"\n??? note\n```\n');
  await buildSite(project, 'artifacts/site');
  await checkSite(project, 'artifacts/site');
  const html = await readFile(resolve(project, 'artifacts/site/index.html'), 'utf8');
  assert.match(html, /=== "Python"/);
  assert.match(html, /\?\?\? note/);
});

test('reports the source path for unsupported document content', async () => {
  const project = await fixture();
  await mkdir(resolve(project, 'docs/guide'));
  await writeFile(resolve(project, 'docs/guide/unsupported.md'), '# Guide\n\n??? note "Details" {unsafe}\n');
  await assert.rejects(buildSite(project, 'artifacts/site'), /guide\/unsupported\.md: unsupported documentation extension: admonitions/);
});

test('accepts bounded flowchart nodes, labels and dotted edges', async () => {
  const project = await fixture();
  await writeFile(resolve(project, 'docs/index.md'), '# Example\n\n```mermaid\nflowchart LR\nSource["source release"]\nSource --> Capture["captured identity"]\nCapture -. "trace backward" .-> Source\nContext["pollen and aDNA"] -. interpreted separately .-> Point[Nordic evidens]\nPoint --> Needed{"Ready?"}\nNeeded -->|yes| Region[RAÄ Sweden + evidence]\nRegion --> Path["makes/packages/<package>.mk"]\n```\n');
  await buildSite(project, 'artifacts/site');
  await checkSite(project, 'artifacts/site');
});

test('admits bounded flowchart chains and labeled decisions', async () => {
  const project = await fixture();
  const file = resolve(project, 'docs/index.md');
  const source = (body: string) => `# Example\n\n\`\`\`mermaid\nflowchart LR\n${body}\n\`\`\`\n`;
  await writeFile(file, source('owner --> proof --> intent --> acceptance\nA{Claim supported?}\nA -- yes --> Y[Accept coherent unit]\nA -- no --> N[Request narrower claim]'));
  await buildSite(project, 'artifacts/site');
  await checkSite(project, 'artifacts/site');
  await writeFile(file, source('A -- <script> --> B'));
  await assert.rejects(buildSite(project, 'artifacts/unsafe'), /unsupported syntax/);
  await writeFile(file, source(Array.from({ length: 502 }, (_, i) => `N${i}`).join(' --> ')));
  await assert.rejects(buildSite(project, 'artifacts/large'), /unsupported syntax/);
});

test('admits bounded line breaks inside quoted diagram labels', async () => {
  const project = await fixture();
  await writeFile(resolve(project, 'docs/index.md'), '# Example\n\n```mermaid\nflowchart LR\nsource["Source identity<br/>and provenance"] --> result["Visible output"]\n```\n');
  await buildSite(project, 'artifacts/site');
  await checkSite(project, 'artifacts/site');
});

test('admits bounded bidirectional edges and quoted edge labels', async () => {
  const project = await fixture();
  await writeFile(resolve(project, 'docs/index.md'), '# Example\n\n```mermaid\nflowchart LR\nhub <--> source\nsource -->|"shared files and checks"| result\n```\n');
  await buildSite(project, 'artifacts/site');
  await checkSite(project, 'artifacts/site');
});

test('admits bounded sequence messages and state transitions', async () => {
  const project = await fixture();
  await writeFile(resolve(project, 'docs/index.md'), '# Example\n\n```mermaid\nsequenceDiagram\nparticipant Author\nparticipant Review as Pull request checks\nAuthor->>Review: request review\nReview-->>Author: reviewable plan\n```\n\n```mermaid\nstateDiagram-v2\n[*] --> Planned\nPlanned --> Complete: checks pass\n```\n');
  await buildSite(project, 'artifacts/site');
  await checkSite(project, 'artifacts/site');
});

test('accepts balanced bounded flowchart subgraphs', async () => {
  const project = await fixture();
  const file = resolve(project, 'docs/index.md');
  const diagram = (body: string) => `# Example\n\n\`\`\`mermaid\nflowchart TB\n${body}\n\`\`\`\n`;
  await writeFile(file, diagram('subgraph Direct[Direct evidence]\nA[Human samples]\nB[Animal samples]\nend\nDirect --> C[Scope]'));
  await buildSite(project, 'artifacts/site');
  await checkSite(project, 'artifacts/site');
  await writeFile(file, diagram('subgraph Outer["data/ — governing evidence state"]\nsubgraph Inner[Nested group]\nA[Human samples]\nend\nend\nOuter --> B[Scope]'));
  await buildSite(project, 'artifacts/nested');
  await checkSite(project, 'artifacts/nested');
  for (const [name, body] of [
    ['unclosed', 'subgraph Direct[Direct evidence]\nA[Human samples]'],
    ['unexpected-end', 'A --> B\nend'],
    ['empty', 'subgraph Direct[Direct evidence]\nend'],
    ['deep', 'subgraph A\nsubgraph B\nsubgraph C\nsubgraph D\nsubgraph E\nsubgraph F\nA --> B\nend\nend\nend\nend\nend\nend'],
    ['directive', 'subgraph Direct[Direct evidence]\nclick A "https://example.org"\nend'],
  ] as const) {
    await writeFile(file, diagram(body));
    await assert.rejects(buildSite(project, `artifacts/${name}`), /unsupported syntax/);
  }
});

test('includes the local diagram runtime only when a diagram is present', async () => {
  const project = await fixture();
  await writeFile(resolve(project, 'docs/index.md'), '# Example\n\n```mermaid\nflowchart LR\nA --> B\n```\n');
  await buildSite(project, 'artifacts/site');
  await checkSite(project, 'artifacts/site');
  assert.match(await readFile(resolve(project, 'artifacts/site/index.html'), 'utf8'), /src="diagram-runtime\.js"/);
  assert.ok((await readFile(resolve(project, 'artifacts/site/diagram-runtime.js'))).length > 0);
  const plain = await fixture();
  await buildSite(plain, 'artifacts/site');
  await assert.rejects(readFile(resolve(plain, 'artifacts/site/diagram-runtime.js')));
});

test('copies and verifies bounded local raster images', async () => {
  const project = await fixture();
  await mkdir(resolve(project, 'docs/images'));
  await mkdir(resolve(project, 'docs/guide'));
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  await writeFile(resolve(project, 'docs/images/dot.png'), png);
  await writeFile(resolve(project, 'docs/index.md'), '# Home\n\n![Dot](images/dot.png)\n\n[Download](images/dot.png)\n');
  await writeFile(resolve(project, 'docs/guide/index.md'), '# Guide\n\n![Dot](../images/dot.png)\n');
  await buildSite(project, 'artifacts/site');
  await checkSite(project, 'artifacts/site');
  assert.ok((await readFile(resolve(project, 'artifacts/site/images/dot.png'))).equals(png));
  assert.match(await readFile(resolve(project, 'artifacts/site/index.html'), 'utf8'), /href="images\/dot\.png"/);
  assert.match(await readFile(resolve(project, 'artifacts/site/guide/index.html'), 'utf8'), /src="\.\.\/images\/dot\.png"/);
  await writeFile(resolve(project, 'artifacts/site/images/dot.png'), 'modified');
  await assert.rejects(checkSite(project, 'artifacts/site'), /modified/);
  await writeFile(resolve(project, 'docs/images/dot.png'), 'not a png');
  await assert.rejects(buildSite(project, 'artifacts/bad-image'), /image signature/);
});

test('accepts the ten MiB image boundary and rejects larger files', async () => {
  const project = await fixture();
  const path = resolve(project, 'docs/large.jpg');
  const image = Buffer.alloc(10_485_760);
  image.set([0xff, 0xd8, 0xff]);
  await writeFile(path, image);
  await writeFile(resolve(project, 'docs/index.md'), '# Example\n\n![Large](large.jpg)\n');
  await buildSite(project, 'artifacts/site');
  await checkSite(project, 'artifacts/site');
  assert.equal((await readFile(resolve(project, 'artifacts/site/large.jpg'))).length, image.length);
  const oversized = Buffer.alloc(10_485_761);
  oversized.set([0xff, 0xd8, 0xff]);
  await writeFile(path, oversized);
  await assert.rejects(buildSite(project, 'artifacts/oversized'), /images exceed size or count limit/);
});

test('preserves admitted authored HTML and omits comments', async () => {
  const project = await fixture();
  const file = resolve(project, 'docs/index.md');
  await writeFile(file, '# Example\n\n<!-- note -->\n\n<div class="links"><a href="https://example.org">Guide</a></div>\n');
  await buildSite(project, 'artifacts/site');
  await checkSite(project, 'artifacts/site');
  const html = await readFile(resolve(project, 'artifacts/site/index.html'), 'utf8');
  assert.match(html, /<div class="links"><a href="https:\/\/example\.org">Guide<\/a><\/div>/);
  assert.doesNotMatch(html, /<!-- note -->/);
});

test('preserves Markdown table alignment without admitting authored styles', async () => {
  const project = await fixture();
  const file = resolve(project, 'docs/index.md');
  const table = '| Left | Center | Right | Default |\n| :--- | :---: | ---: | --- |\n| One | Two | Three | Four |\n';
  assert.match(renderMarkdown(table), /<th style="text-align:left">Left<\/th>/);
  await writeFile(file, `# Tables\n\n${table}`);
  await buildSite(project, 'artifacts/site');
  await checkSite(project, 'artifacts/site');
  const html = await readFile(resolve(project, 'artifacts/site/index.html'), 'utf8');
  assert.match(html, /<th class="table-align-left">Left<\/th>/);
  assert.match(html, /<th class="table-align-center">Center<\/th>/);
  assert.match(html, /<td class="table-align-right">Three<\/td>/);
  assert.match(html, /<td>Four<\/td>/);
  await writeFile(file, '# Unsafe\n\n<span style="color:red">Text</span>\n');
  await assert.rejects(buildSite(project, 'artifacts/unsafe'), /unsafe markup/);
});

test('copies bounded local MP4 media and preserves figure markup', async () => {
  const project = await fixture();
  const file = resolve(project, 'docs/index.md');
  await mkdir(resolve(project, 'docs/media'));
  const video = Buffer.from('000000186674797069736f6d0000000069736f6d69736f32', 'hex');
  await writeFile(resolve(project, 'docs/media/example.mp4'), video);
  await writeFile(resolve(project, 'docs/media/poster.png'), Buffer.from('89504e470d0a1a0a', 'hex'));
  await writeFile(file, '# Media\n\n<figure><video controls preload="metadata" muted playsinline poster="media/poster.png" aria-labelledby="caption"><source src="media/example.mp4" type="video/mp4"></video><figcaption id="caption">A local clip</figcaption></figure>\n\n[Download](media/example.mp4)\n');
  const references = (await planSite(project)).links[0]?.references ?? [];
  assert.ok(references.some((item) => item.kind === 'video' && item.target === 'media/example.mp4'));
  assert.ok(references.some((item) => item.kind === 'image' && item.target === 'media/poster.png'));
  assert.ok(references.some((item) => item.kind === 'asset' && item.target === 'media/example.mp4'));
  await buildSite(project, 'artifacts/site');
  await checkSite(project, 'artifacts/site');
  assert.deepEqual(await readFile(resolve(project, 'artifacts/site/media/example.mp4')), video);
  const html = await readFile(resolve(project, 'artifacts/site/index.html'), 'utf8');
  assert.match(html, /<figcaption id="caption">A local clip<\/figcaption>/);
  assert.match(html, /<source src="media\/example.mp4" type="video\/mp4">/);
  assert.match(html, /poster="media\/poster.png"/);
  await writeFile(resolve(project, 'docs/media/example.mp4'), Buffer.concat([video, Buffer.from('changed')]));
  await assert.rejects(checkSite(project, 'artifacts/site'), /stale/);
  await writeFile(resolve(project, 'docs/media/example.mp4'), video);
  await writeFile(file, '# Media\n\n<video controls aria-label="Clip"><source src="https://example.org/a.mp4" type="video/mp4"></video>\n');
  await assert.rejects(buildSite(project, 'artifacts/external'), /local video/);
  await writeFile(file, '# Media\n\n<video controls aria-label="Clip" poster="https://example.org/poster.png" src="media/example.mp4"></video>\n');
  await assert.rejects(buildSite(project, 'artifacts/external-poster'), /local video/);
  await writeFile(file, '# Media\n\n<video autoplay src="media/example.mp4"></video>\n');
  await assert.rejects(buildSite(project, 'artifacts/autoplay'), /unsafe markup/);
  await writeFile(file, '# Media\n\n<video controls src="media/example.mp4"></video>\n');
  await assert.rejects(buildSite(project, 'artifacts/unnamed'), /accessible name/);
  await writeFile(file, '# Media\n\n<video controls aria-labelledby="missing" src="media/example.mp4"></video>\n');
  await assert.rejects(buildSite(project, 'artifacts/missing-label'), /missing id/);
  await writeFile(resolve(project, 'docs/media/example.mp4'), 'not an MP4');
  await assert.rejects(buildSite(project, 'artifacts/invalid'), /video signature/);
  await writeFile(resolve(project, 'docs/media/example.mp4'), Buffer.alloc(10_485_761));
  await assert.rejects(buildSite(project, 'artifacts/oversized'), /videos exceed size/);
});

test('preserves local caption tracks and rejects unsupported track sources', async () => {
  const project = await fixture();
  const file = resolve(project, 'docs/index.md');
  await writeFile(resolve(project, 'docs/clip.mp4'), Buffer.from('000000186674797069736f6d0000000069736f6d69736f32', 'hex'));
  const captions = 'WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nHello.\n';
  await writeFile(resolve(project, 'docs/clip.vtt'), captions);
  const video = (source: string) => `# Media\n\n<video controls aria-label="Clip" src="clip.mp4"><track kind="captions" src="${source}" srclang="en" label="English" default></video>\n`;
  await writeFile(file, video('clip.vtt'));
  await buildSite(project, 'artifacts/site');
  await checkSite(project, 'artifacts/site');
  const html = await readFile(resolve(project, 'artifacts/site/index.html'), 'utf8');
  assert.match(html, /<track kind="captions" src="clip\.vtt" srclang="en" label="English" default="">/);
  assert.equal(await readFile(resolve(project, 'artifacts/site/clip.vtt'), 'utf8'), captions);
  await writeFile(resolve(project, 'docs/clip.vtt'), `${captions}\nChanged.\n`);
  await assert.rejects(checkSite(project, 'artifacts/site'), /stale/);
  await writeFile(file, video('https://example.org/clip.vtt'));
  await assert.rejects(buildSite(project, 'artifacts/external'), /local caption/);
  await writeFile(file, video('%ZZ.vtt'));
  await assert.rejects(buildSite(project, 'artifacts/encoding'), /caption asset encoding/);
  await writeFile(file, video('clip.vtt').replace('srclang="en"', 'srclang="not valid"'));
  await assert.rejects(buildSite(project, 'artifacts/language'), /language and label/);
  await writeFile(file, video('clip.vtt').replace('</video>', '<track kind="captions" src="clip.vtt" srclang="en" label="Other" default></video>'));
  await assert.rejects(buildSite(project, 'artifacts/defaults'), /one default/);
  await writeFile(file, video('clip.vtt'));
  await writeFile(resolve(project, 'docs/clip.vtt'), 'not WebVTT');
  await assert.rejects(buildSite(project, 'artifacts/invalid'), /WebVTT/);
  await writeFile(resolve(project, 'docs/clip.vtt'), Buffer.alloc(1_048_577));
  await assert.rejects(buildSite(project, 'artifacts/oversized'), /captions exceed size/);
});

test('preserves supported front matter and rejects ambiguous or unsupported metadata', async () => {
  const project = await fixture();
  const file = resolve(project, 'docs/index.md');
  await writeFile(file, '---\ntitle: "<Research>"\ndescription: \'Research & "evidence"\'\naudience: reader\ntype: index\nstatus: canonical\nowner: example\nlast_reviewed: 2026-07-22\nreview_scope: "Navigation & links"\n---\n# Example\n');
  await buildSite(project, 'artifacts/site');
  await checkSite(project, 'artifacts/site');
  const html = await readFile(resolve(project, 'artifacts/site/index.html'), 'utf8');
  assert.match(html, /<title>&lt;Research&gt;<\/title>/);
  assert.match(html, /name="bijux:last_reviewed" content="2026-07-22"/);
  assert.match(html, /name="bijux:review_scope" content="Navigation &amp; links"/);
  assert.match(html, /name="description" content="Research &amp; &quot;evidence&quot;"/);
  assert.doesNotMatch(html, /title:.*Research/);
  for (const frontMatter of [
    'title: One\ntitle: Two',
    'unknown: value',
    'title: [nested]',
    'title: &name Example\nowner: *name',
  ]) {
    await writeFile(file, `---\n${frontMatter}\n---\n# Example\n`);
    await assert.rejects(buildSite(project, 'artifacts/invalid'));
  }
  await writeFile(file, '---\ntitle: Missing close\n');
  await assert.rejects(buildSite(project, 'artifacts/invalid'), /unterminated/);
});

test('uses page headings for document titles when front matter has no title', async () => {
  const project = await fixture();
  await writeFile(resolve(project, 'bijux.toml'), '[docs]\ntitle = "Example site"\n');
  await writeFile(resolve(project, 'docs/index.md'), '# A & B\n');
  await writeFile(resolve(project, 'docs/explicit.md'), '---\ntitle: Explicit\n---\n# Different heading\n');
  await writeFile(resolve(project, 'docs/untitled.md'), 'Text without a heading.\n');
  await buildSite(project, 'artifacts/site');
  await checkSite(project, 'artifacts/site');
  assert.match(await readFile(resolve(project, 'artifacts/site/index.html'), 'utf8'), /<title>A &amp; B<\/title>/);
  assert.match(await readFile(resolve(project, 'artifacts/site/explicit/index.html'), 'utf8'), /<title>Explicit<\/title>/);
  assert.match(await readFile(resolve(project, 'artifacts/site/untitled/index.html'), 'utf8'), /<title>Example site<\/title>/);
});

test('clean builds reproduce the admitted output and detect missing or changed evidence', async () => {
  const project = await fixture();
  await writeFile(resolve(project, 'docs/index.md'), '# Home\n\n[Guide](guide.md#details)\n');
  await writeFile(resolve(project, 'docs/guide.md'), '# Guide\n\n## Details\n');
  await buildSite(project, 'artifacts/first');
  await buildSite(project, 'artifacts/second');
  await checkSite(project, 'artifacts/first');
  await checkSite(project, 'artifacts/second');
  const plan = await planSite(project);
  for (const { path } of plan.outputs) {
    assert.deepEqual(await readFile(resolve(project, 'artifacts/first', path)), await readFile(resolve(project, 'artifacts/second', path)), path);
  }
  assert.deepEqual(await readFile(resolve(project, 'artifacts/first/build.json')), await readFile(resolve(project, 'artifacts/second/build.json')));
  await rm(resolve(project, 'artifacts/second/guide/index.html'));
  await assert.rejects(checkSite(project, 'artifacts/second'), /incomplete|unexpected/);
  await checkSite(project, 'artifacts/first');
  await writeFile(resolve(project, 'docs/guide.md'), '# Guide\n\n## Changed\n');
  await assert.rejects(checkSite(project, 'artifacts/first'));
  await writeFile(resolve(project, 'docs/guide.md'), '# Guide\n\n## Details\n');
  await checkSite(project, 'artifacts/first');
  await writeFile(resolve(project, 'artifacts/first/build.json'), '{}\n');
  await assert.rejects(checkSite(project, 'artifacts/first'), /stale or modified/);
});

test('preserves passive scientific subscripts and superscripts without admitting active attributes', async () => {
  const project = await fixture();
  const file = resolve(project, 'docs/index.md');
  await writeFile(file, '# Notation\n\nH<sub>2</sub>O and m<sup>2</sup> are displayed as written.\n');
  await buildSite(project, 'artifacts/site');
  await checkSite(project, 'artifacts/site');
  const html = await readFile(resolve(project, 'artifacts/site/index.html'), 'utf8');
  assert.match(html, /H<sub>2<\/sub>O and m<sup>2<\/sup>/);
  await writeFile(file, '# Notation\n\nH<sub onclick="alert(1)">2</sub>O\n');
  await assert.rejects(buildSite(project, 'artifacts/unsafe'), /unsafe markup/);
});

test('refuses an unsupported scientific SVG instead of omitting its figure', async () => {
  const project = await fixture();
  await writeFile(resolve(project, 'docs/index.md'), '# Result\n\n![A caption with units](figure.svg)\n');
  await writeFile(resolve(project, 'docs/figure.svg'), '<svg xmlns="http://www.w3.org/2000/svg"></svg>\n');
  await assert.rejects(buildSite(project, 'artifacts/site'), /unsupported documentation input: figure\.svg/);
});

test('reports unsupported TeX without misclassifying escaped text or code', async () => {
  const project = await fixture();
  const file = resolve(project, 'docs/index.md');
  for (const [name, notation] of [['inline', '$x_i$'], ['display', '$$x^2$$'], ['multiline', '$$\nx^2\n$$'], ['parentheses', '\\(x_i\\)'], ['brackets', '\\[x^2\\]']] as const) {
    await writeFile(file, `# Notation\n\n${notation}\n`);
    const report = await inspectProject(project);
    assert.ok(report.diagnostics.some((item) => item.message.includes('unsupported scientific notation: TeX math')), name);
    await assert.rejects(buildSite(project, `artifacts/${name}`), /unsupported scientific notation: TeX math/);
  }
  await writeFile(file, '# Literal text\n\n`$x_i$` and \\$x_i\\$ are literals. Cost changed from $5 to $10.\n\n```text\n$$x^2$$\n```\n');
  await buildSite(project, 'artifacts/literal');
  await checkSite(project, 'artifacts/literal');
});

test('indexes admitted headings as stable encoded destinations', async () => {
  const project = await fixture();
  await mkdir(resolve(project, 'docs/private'));
  await writeFile(resolve(project, 'docs/private/secret.md'), '# Private\n\n## Confidential heading\n');
  await writeFile(resolve(project, 'bijux.toml'), '[docs.scope]\nexclude = ["/private/**"]\n');
  await writeFile(resolve(project, 'docs/index.md'), '# Overview\n\n## Ålder evidence\n\nFirst detail.\n\n## Ålder evidence\n\nSecond detail.\n');
  await buildSite(project, 'artifacts/site');
  await checkSite(project, 'artifacts/site');
  const entries: { title: string; href: string; text: string }[] = JSON.parse(await readFile(resolve(project, 'artifacts/site/search-index.json'), 'utf8'));
  assert.ok(entries.some((item) => item.href === './#%C3%A5lder-evidence' && item.title.includes('Ålder evidence')));
  assert.ok(entries.some((item) => item.href === './#%C3%A5lder-evidence-1'));
  assert.ok(!entries.some((item) => item.title.includes('Confidential heading') || item.href.includes('private/')));
});
