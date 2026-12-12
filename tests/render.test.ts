import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, symlink, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { buildSite, checkSite, renderMarkdown } from '@bijux/ui-core';

test('renders Markdown and escapes raw HTML', () => {
  const result = renderMarkdown('# Hello\n\n<script>alert(1)</script>\n');
  assert.match(result, /<h1>Hello<\/h1>/);
  assert.match(result, /&lt;script&gt;/);
  assert.doesNotMatch(result, /<script>/);
});

test('does not render a javascript link', () => {
  assert.doesNotMatch(renderMarkdown('[unsafe](javascript:alert(1))'), /href="javascript:/i);
});

test('CLI renders an actual document', () => {
  const output = execFileSync(process.execPath, ['packages/cli/dist/index.js', 'render', 'examples/showcase/index.md'], { encoding: 'utf8' });
  assert.match(output, /<h1>Bijux UI<\/h1>/);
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

test('builds a site and rejects stale or altered output', async () => {
  const project = await fixture();
  await buildSite(project, 'artifacts/site');
  await checkSite(project, 'artifacts/site');
  assert.match(await readFile(resolve(project, 'artifacts/site/index.html'), 'utf8'), /<h1>Example<\/h1>/);
  await assert.rejects(buildSite(project, 'artifacts/site'));
  await writeFile(resolve(project, 'docs/index.md'), '# Changed\n');
  await assert.rejects(checkSite(project, 'artifacts/site'), /stale/);
  await writeFile(resolve(project, 'docs/index.md'), '# Example\n');
  await writeFile(resolve(project, 'artifacts/site/index.html'), 'modified');
  await assert.rejects(checkSite(project, 'artifacts/site'), /modified/);
});

test('rejects output outside artifacts and incomplete sites', async () => {
  const project = await fixture();
  await assert.rejects(buildSite(project, 'outside'));
  await mkdir(resolve(project, 'artifacts/incomplete'));
  await assert.rejects(checkSite(project, 'artifacts/incomplete'));
});

test('rejects an artifacts symlink', async () => {
  const project = await fixture();
  await symlink(resolve(project, 'docs'), resolve(project, 'artifacts'));
  await assert.rejects(buildSite(project, 'artifacts/site'), /symlink/);
});

test('CLI builds and checks a site from its arguments', async () => {
  const project = await fixture();
  const cli = resolve('packages/cli/dist/index.js');
  for (const command of ['build', 'check']) {
    const result = spawnSync(process.execPath, [cli, command, '--project', project, '--output', 'artifacts/site'], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
  }
});
