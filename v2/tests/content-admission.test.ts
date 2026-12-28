import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { lstat, mkdir, mkdtemp, readFile, realpath, symlink, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { buildSite, checkSite } from '@bijux/ui-core';

async function fixture(): Promise<string> {
  const parent = resolve('artifacts/content-admission');
  await mkdir(parent, { recursive: true });
  const project = await mkdtemp(resolve(parent, 'consumer-'));
  await mkdir(resolve(project, 'docs'));
  return project;
}

const diagram = (lines: string[]): string => `\`\`\`mermaid\nflowchart LR\n${lines.join('\n')}\n\`\`\`\n`;

test('all admitted flowchart edge forms share the complete build edge budget', async () => {
  const forms = ['A --> B', 'A --- B', 'A <--> B', 'A -- label --> B', 'A -. label .-> B', 'A -->|label| B'];
  const before = Array.from({ length: 249 }, () => 'A --> B --> C');
  for (const [index, edge] of forms.entries()) {
    const project = await fixture();
    const exact = diagram([...before, edge, 'C --> D']);
    await writeFile(resolve(project, 'docs/index.md'), '# Limit\n\n' + exact);
    await buildSite(project, 'artifacts/site');
    await writeFile(resolve(project, 'docs/index.md'), '# Over limit\n\n' + diagram([...before, edge, 'C --> D', 'D --- A']));
    await assert.rejects(buildSite(project, `artifacts/over-limit-${index}`), /diagram|Mermaid/i);
  }
  const project = await fixture();
  await writeFile(resolve(project, 'docs/index.md'), '# Limit\n\n' + diagram([...before, 'A --- B', 'C --> D']));
  await buildSite(project, 'artifacts/site');
  await writeFile(resolve(project, 'docs/index.md'), '# Over limit\n\n' + diagram([...before, 'A --- B', 'C --> D', 'D --- A']));
  await assert.rejects(buildSite(project, 'artifacts/over-limit'), /diagram|Mermaid/i);
});

test('standalone labels and group syntax do not consume diagram edges', async () => {
  const exact = Array.from({ length: 250 }, () => 'A --> B --> C');
  for (const lines of [[...exact, 'D["literal --- text"]'], ['subgraph Owner["not an --- edge"]', ...exact, 'end']]) {
    const project = await fixture();
    await writeFile(resolve(project, 'docs/index.md'), '# Label\n\n' + diagram(lines));
    await buildSite(project, 'artifacts/site');
  }
});

const media = [
  ['image.gif', Buffer.from('GIF89a', 'ascii')],
  ['image.webp', Buffer.from('524946460000000057454250', 'hex')],
  ['video.mp4', Buffer.from('000000186674797069736f6d', 'hex')],
] as const;

test('public builds compare exact media marker bytes and refuse altered or truncated markers', async () => {
  for (const [name, bytes] of media) {
    const project = await fixture();
    await writeFile(resolve(project, 'docs/index.md'), '# Media\n');
    const file = resolve(project, 'docs', name);
    await writeFile(file, bytes);
    await buildSite(project, 'artifacts/site');
    await checkSite(project, 'artifacts/site');
    const markers = name.endsWith('.mp4') ? [4, 5, 6, 7] : name.endsWith('.webp') ? [0, 1, 2, 3, 8, 9, 10, 11] : [0, 1, 2, 3, 4, 5];
    for (const offset of markers) {
      const changed = Buffer.from(bytes);
      changed[offset] = changed[offset]! | 0x80;
      await writeFile(file, changed);
      await assert.rejects(buildSite(project, 'artifacts/altered'), /signature/);
    }
    await writeFile(file, bytes.subarray(0, bytes.length - 1));
    await assert.rejects(buildSite(project, 'artifacts/truncated'), /signature/);
  }
});

test('build and check refuse every source-directory alias while preserving ordinary nested sources', async () => {
  const project = await fixture();
  await mkdir(resolve(project, 'content/docs'), { recursive: true });
  await writeFile(resolve(project, 'content/docs/index.md'), '# Nested\n');
  await writeFile(resolve(project, 'bijux.toml'), '[docs]\nsource="content/docs"\n');
  await buildSite(project, 'artifacts/site');
  await checkSite(project, 'artifacts/site');
  await symlink(resolve(project, 'content'), resolve(project, 'alias'));
  await symlink(resolve(project, 'content/docs'), resolve(project, 'final'));
  for (const source of ['alias/docs', 'final']) {
    await writeFile(resolve(project, 'bijux.toml'), `[docs]\nsource="${source}"\n`);
    await assert.rejects(buildSite(project, 'artifacts/aliased'), /source.*real|symlink/);
    await assert.rejects(checkSite(project, 'artifacts/site'), /source.*real|symlink/);
  }
});

test('complete visited-entry census includes hidden and excluded roots before publishing output', async () => {
  const project = await fixture();
  await writeFile(resolve(project, 'docs/index.md'), '# Census\n');
  await writeFile(resolve(project, 'bijux.toml'), '[docs.scope]\nexclude=["/excluded/**"]\n');
  await mkdir(resolve(project, 'docs/excluded'));
  for (let index = 0; index < 19_998; index += 1) await mkdir(resolve(project, 'docs', `.hidden-${index}`));
  await buildSite(project, 'artifacts/exact');
  await mkdir(resolve(project, 'docs/.over-limit'));
  await assert.rejects(buildSite(project, 'artifacts/over-limit'), /entry|census/);
  await assert.rejects(lstat(resolve(project, 'artifacts/over-limit')), { code: 'ENOENT' });
});

test('media changed between census and reading refuses with a deterministic reader', async () => {
  const { discoverContent } = await import(pathToFileURL(resolve('packages/core/dist/content/discovery.js')).href) as {
    discoverContent: (project: string, directory: string, scope: { exclude: string[] }, read: (path: string, expected: number) => Promise<Buffer>) => Promise<unknown>;
  };
  for (const [name, bytes] of [...media, ['caption.vtt', Buffer.from('WEBVTT\n\n', 'utf8')]] as [string, Buffer][]) {
    const project = await fixture();
    await writeFile(resolve(project, 'docs/index.md'), '# Stable\n');
    await writeFile(resolve(project, 'docs', name), Buffer.concat([bytes, Buffer.from('\n\n')]));
    const file = await realpath(resolve(project, 'docs', name));
    for (const delta of [-1, 1]) {
      const read = async (path: string): Promise<Buffer> => {
        const body = await readFile(path);
        return path === file ? delta < 0 ? body.subarray(0, body.length - 1) : Buffer.concat([body, Buffer.from('\n')]) : body;
      };
      await assert.rejects(discoverContent(project, 'docs', { exclude: [] }, read), /changed|size/);
    }
  }
});

test('ordinary thousand-page sources remain inside the complete entry and page limits', async () => {
  const project = await fixture();
  await writeFile(resolve(project, 'docs/index.md'), '# Index\n');
  for (let index = 1; index < 1000; index += 1) await writeFile(resolve(project, 'docs', `page-${index}.md`), `# Page ${index}\n`);
  await buildSite(project, 'artifacts/site');
  await checkSite(project, 'artifacts/site');
  assert.ok((await lstat(resolve(project, 'artifacts/site/page-999/index.html'))).isFile());
});

test('captured media bytes retain exact admitted per-file size limits', async () => {
  const project = await fixture();
  await writeFile(resolve(project, 'docs/index.md'), '# Exact media limits\n');
  for (const [name, prefix] of [...media, ['caption.vtt', Buffer.from('WEBVTT\n\n', 'utf8')]] as [string, Buffer][]) {
    const bytes = Buffer.alloc(name.endsWith('.vtt') ? 1_048_576 : 10_485_760, name.endsWith('.vtt') ? 0x20 : 0);
    prefix.copy(bytes);
    await writeFile(resolve(project, 'docs', name), bytes);
  }
  await buildSite(project, 'artifacts/site');
  await checkSite(project, 'artifacts/site');
});

test('native manifests and CLI rendering refuse malformed UTF-8 without replacement text', async () => {
  for (const [name, before, after] of [
    ['package.json', '{"bijux":{"docs":{"title":"', '"}}}'],
    ['pyproject.toml', '[tool.bijux.docs]\ntitle="', '"\n'],
    ['Cargo.toml', '[package.metadata.bijux.docs]\ntitle="', '"\n'],
    ['bijux.toml', '[docs]\ntitle="', '"\n'],
  ]) {
    const project = await fixture();
    await writeFile(resolve(project, 'docs/index.md'), '# Valid\n');
    await writeFile(resolve(project, name!), Buffer.concat([Buffer.from(before!), Buffer.from([0xc3, 0x28]), Buffer.from(after!)]));
    await assert.rejects(buildSite(project, 'artifacts/site'), /UTF-8|UTF8/i);
  }
  const project = await fixture();
  const source = resolve(project, 'docs/index.md');
  await writeFile(source, Buffer.concat([Buffer.from('# Invalid\n'), Buffer.from([0xc3, 0x28])]));
  const invalid = spawnSync(process.execPath, ['packages/cli/dist/index.js', 'render', source], { encoding: 'utf8' });
  assert.notEqual(invalid.status, 0);
  assert.equal(invalid.stdout, '');
  assert.match(invalid.stderr, /UTF-8|UTF8/i);
  await writeFile(source, '# Bökesjön 中文\n');
  const valid = spawnSync(process.execPath, ['packages/cli/dist/index.js', 'render', source], { encoding: 'utf8' });
  assert.equal(valid.status, 0, valid.stderr);
  assert.match(valid.stdout, /Bökesjön 中文/);
  await writeFile(resolve(project, 'bijux.toml'), '[docs]\ntitle="Bökesjön 中文"\n');
  await buildSite(project, 'artifacts/site');
  await checkSite(project, 'artifacts/site');
});

test('public URL identities require explicit HTTPS authorities and unaltered paths', async () => {
  for (const [key, value] of [
    ['site_url', 'https:example.invalid/preview/'],
    ['site_url', 'https:/example.invalid/preview/'],
    ['site_url', 'https://example.invalid/other/../preview/'],
    ['site_url', 'https://example.invalid/other/%2e%2e/preview/'],
    ['repository_url', 'https:github.com/bijux/example'],
    ['repository_url', 'https://github.com/other/../bijux/example'],
  ]) {
    const project = await fixture();
    await writeFile(resolve(project, 'docs/index.md'), '# Identity\n');
    await writeFile(resolve(project, 'bijux.toml'), `[docs]\nbase_path="/preview/"\n[docs.identity]\n${key}="${value}"\n`);
    await assert.rejects(buildSite(project, 'artifacts/site'), /URL|HTTPS|path|authority/);
  }
  const project = await fixture();
  await writeFile(resolve(project, 'docs/index.md'), '# Identity\n');
  await writeFile(resolve(project, 'bijux.toml'), '[docs]\nbase_path="/preview/"\n[docs.identity]\nsite_url="https://example.invalid:443/preview/"\nrepository_url="https://github.com/bijux/example"\nrepository_name="Source"\nedit_path="edit/main/docs/"\n');
  await buildSite(project, 'artifacts/site');
  await checkSite(project, 'artifacts/site');
  const html = await readFile(resolve(project, 'artifacts/site/index.html'), 'utf8');
  assert.match(html, /rel="canonical" href="https:\/\/example\.invalid\/preview\/"/);
  assert.match(html, /href="https:\/\/github\.com\/bijux\/example\/edit\/main\/docs\/index\.md"/);
});
