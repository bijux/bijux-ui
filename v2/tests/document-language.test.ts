import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { diagnosticPreview, siteSettings } from '@bijux/ui-core';
import { languageConsumer } from './fixtures/document-language.js';

function cli(project: string, command: 'build' | 'check') {
  return spawnSync(process.execPath, ['packages/cli/dist/index.js', command, '--project', project,
    command === 'build' ? '--output' : '--site', 'artifacts/site'], { encoding: 'utf8' });
}

for (const [file, body] of [
  ['package.json', JSON.stringify({ bijux: { docs: { language: 'SV-se' } } })],
  ['pyproject.toml', '[tool.bijux.docs]\nlanguage="SV-se"\n'],
  ['Cargo.toml', '[workspace.metadata.bijux.docs]\nlanguage="SV-se"\n'],
  ['bijux.toml', '[docs]\nlanguage="SV-se"\n'],
]) {
  test(`the ${file} authority admits a canonical declared content language`, async () => {
    const project = await languageConsumer();
    await rm(resolve(project, 'package.json'));
    await writeFile(resolve(project, file!), body!);
    const settings = await siteSettings(project) as unknown as Record<string, unknown>;
    assert.equal(settings.language, 'sv-SE');
  });
}

test('public builds bind site, article, inline and generated language metadata', async () => {
  const project = await languageConsumer();
  const built = cli(project, 'build');
  assert.equal(built.status, 0, built.stderr);
  const checked = cli(project, 'check');
  assert.equal(checked.status, 0, checked.stderr);
  const site = resolve(project, 'artifacts/site');
  const home = await readFile(resolve(site, 'index.html'), 'utf8');
  assert.match(home, /<html lang="sv">/);
  assert.match(home, /<span lang="zh">中文标题<\/span>/);
  const article = await readFile(resolve(site, 'english/index.html'), 'utf8');
  assert.match(article, /<html lang="sv">/);
  assert.match(article, /<main[^>]*lang="en"/);
  for (const name of ['site-index.html', 'search.html', 'old/index.html']) {
    const html = await readFile(resolve(site, name), 'utf8');
    assert.match(html, /<html lang="sv">/);
    assert.match(html, /<main[^>]*lang="en"/);
  }
  const entries = JSON.parse(await readFile(resolve(site, 'search-index.json'), 'utf8')) as Record<string, unknown>[];
  assert.ok(entries.some((entry) => entry.title === 'English article' && entry.language === 'en'));
  assert.ok(entries.some((entry) => entry.title === 'Svensk sida' && entry.language === 'sv'));
});

test('diagnostic metadata uses the admitted site and article declarations', async () => {
  const project = await languageConsumer();
  const preview = await diagnosticPreview(project);
  assert.match(preview.pages.get('/pages/') ?? '', /<html lang="sv">/);
  assert.match(preview.pages.get('/pages/english/') ?? '', /<main[^>]*lang="en"/);
  assert.match(preview.pages.get('/') ?? '', /<main[^>]*lang="en"/);
  assert.match(preview.pages.get('/pages/') ?? '', /<aside[^>]*lang="en"/);
});

test('diagnostic fallback text keeps its interface language and authored content declarations', async () => {
  const project = await languageConsumer();
  await writeFile(resolve(project, 'docs/index.md'), '# Svensk sida\n\n[Saknad](missing.md)\n\n![Bild](missing.png)\n');
  const preview = await diagnosticPreview(project);
  const html = preview.pages.get('/pages/') ?? '';
  assert.match(html, /<span lang="en" title="Not included in this diagnostic preview"><a lang="sv">Saknad/);
  assert.match(html, /<span lang="en" title="Not included in this diagnostic preview"><img alt="Bild" lang="sv">/);
});

test('absent language settings retain the existing English default', async () => {
  const project = await languageConsumer(null);
  await writeFile(resolve(project, 'docs/index.md'), '# English default\n');
  await writeFile(resolve(project, 'docs/english.md'), '# Another English page\n');
  const built = cli(project, 'build');
  assert.equal(built.status, 0, built.stderr);
  assert.match(await readFile(resolve(project, 'artifacts/site/index.html'), 'utf8'), /<html lang="en">/);
});

test('invalid declarations and inline language attributes refuse rather than become markup', async () => {
  for (const language of ['', 'en_US', 'en,sv', 'sv" onload="x', 'a'.repeat(65), 1, true, []]) {
    const project = await languageConsumer();
    await writeFile(resolve(project, 'package.json'), JSON.stringify({ bijux: { docs: { language } } }));
    assert.notEqual(cli(project, 'build').status, 0);
  }
  for (const declaration of ['language: "en_US"', 'language: false']) {
    const project = await languageConsumer();
    await writeFile(resolve(project, 'docs/english.md'), `---\n${declaration}\n---\n# English\n`);
    assert.notEqual(cli(project, 'build').status, 0);
  }
  const project = await languageConsumer();
  await writeFile(resolve(project, 'docs/index.md'), '# Invalid\n\n<span lang="en_US">Text</span>\n');
  assert.notEqual(cli(project, 'build').status, 0);
});

test('unresolved configuration cannot invent a source-content language in diagnostics', async () => {
  const project = await languageConsumer();
  await writeFile(resolve(project, 'bijux.toml'), '[docs]\nlanguage="en"\n');
  const preview = await diagnosticPreview(project);
  const report = preview.report as unknown as Record<string, unknown>;
  assert.equal(report.language, null);
  assert.match(preview.pages.get('/pages/') ?? '', /<html lang="">/);
  assert.match(preview.pages.get('/pages/') ?? '', /<aside[^>]*lang="en"/);
});
