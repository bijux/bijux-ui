import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { buildSite, checkSite, planSite } from '@bijux/ui-core';

interface Projection {
  repository: string; source_revision: string; source_path: string; preview_source: string;
  replacements: { canonical: string }[];
}

function combinedRoutes(pages: Projection[], files: [string, string][]): Map<string, Projection> {
  const outputs = new Set(files.map(([path]) => path));
  const routes = new Map<string, Projection>();
  for (const page of pages) {
    assert.match(page.repository, /^bijux\/[a-z0-9.-]+$/);
    assert.match(page.source_revision, /^[a-f0-9]{40}$/);
    assert.match(page.preview_source, /^docs\/(?:[A-Za-z0-9_-]+\/)*index\.md$/);
    const output = page.preview_source.slice('docs/'.length).replace(/\.md$/, '.html');
    const key = output.toLowerCase();
    assert.ok(!routes.has(key), `cross-source route collision: ${output}`);
    assert.ok(outputs.has(output), `built route missing: ${output}`);
    for (const link of page.replacements) {
      const url = new URL(link.canonical);
      assert.equal(url.origin, 'https://bijux.io');
    }
    routes.set(key, page);
  }
  return routes;
}

test('the recorded Hub projection combines source owners without route collisions', async () => {
  const mapping = JSON.parse(await readFile('docs/isolated-hub-route-mapping.json', 'utf8')) as { pages: Projection[] };
  const builds = JSON.parse(await readFile('docs/isolated-hub-output-manifests.json', 'utf8')) as Record<string, { sha256: string; files: [string, string][] }>;
  assert.equal(mapping.pages.length, 3);
  assert.equal(new Set(mapping.pages.map((page) => page.repository)).size, 2);
  assert.equal(mapping.pages.flatMap((page) => page.replacements).length, 76);
  for (const base of ['root', 'nested']) {
    const build = builds[base]!;
    assert.equal(createHash('sha256').update(JSON.stringify(build.files)).digest('hex'), build.sha256);
    const routes = combinedRoutes(mapping.pages, build.files);
    assert.deepEqual([...routes.keys()].sort(), ['bijux-pollenomics/index.html', 'bijux-pollenomics/public/nordic-atlas/index.html', 'index.html']);
    const collision = { ...mapping.pages[1]!, preview_source: mapping.pages[0]!.preview_source };
    assert.throws(() => combinedRoutes([...mapping.pages, collision], build.files), /cross-source route collision/);
    assert.throws(() => combinedRoutes(mapping.pages, build.files.filter(([path]) => path !== 'index.html')), /built route missing/);
  }
});

test('only published canonical pages enter the sitemap at root and nested bases', async () => {
  await mkdir('artifacts/curated-routes', { recursive: true });
  for (const base of ['/', '/preview/']) {
    const project = await mkdtemp(resolve('artifacts/curated-routes/site-'));
    await mkdir(resolve(project, 'docs'));
    await writeFile(resolve(project, 'docs/index.md'), '# Home\n');
    await writeFile(resolve(project, 'docs/guide.md'), '# Guide\n');
    await writeFile(resolve(project, 'docs/retired.md'), '# Retired page\n');
    const configure = async (excluded: string[]): Promise<void> => {
      await writeFile(resolve(project, 'package.json'), JSON.stringify({ bijux: { docs: {
        base_path: base, identity: { site_url: `https://example.invalid${base}` },
        navigation: [{ label: 'Home', page: 'index.md' }], scope: { exclude: excluded },
        redirects: [{ from: 'old.md', to: 'guide.md' }],
      } } }));
    };
    await configure([]);
    await buildSite(project, 'artifacts/before');
    await checkSite(project, 'artifacts/before');
    const before = await readFile(resolve(project, 'artifacts/before/sitemap.xml'), 'utf8');
    assert.ok(before.includes(`https://example.invalid${base}retired/`));
    assert.ok(before.includes(`https://example.invalid${base}guide/`));
    assert.ok(!before.includes(`https://example.invalid${base}old/`));
    await configure(['/retired.md']);
    await buildSite(project, 'artifacts/after');
    await checkSite(project, 'artifacts/after');
    await assert.rejects(readFile(resolve(project, 'artifacts/after/retired/index.html')), /ENOENT/);
    const after = await readFile(resolve(project, 'artifacts/after/sitemap.xml'), 'utf8');
    assert.ok(!after.includes(`https://example.invalid${base}retired/`));
    assert.ok(after.includes(`https://example.invalid${base}guide/`));
    assert.ok(!(await readFile(resolve(project, 'artifacts/after/search-index.json'), 'utf8')).includes('retired/'));
    assert.ok((await readFile(resolve(project, 'artifacts/after/search-index.json'), 'utf8')).includes('guide/'));
  }
});

test('preview sites without a canonical origin publish no sitemap', async () => {
  await mkdir('artifacts/curated-routes', { recursive: true });
  const project = await mkdtemp(resolve('artifacts/curated-routes/site-'));
  await mkdir(resolve(project, 'docs'));
  await writeFile(resolve(project, 'docs/index.md'), '# Home\n');
  await buildSite(project, 'artifacts/site');
  await checkSite(project, 'artifacts/site');
  await assert.rejects(readFile(resolve(project, 'artifacts/site/sitemap.xml')), /ENOENT/);
});

test('redirect cycles and missing fragment destinations are refused', async () => {
  await mkdir('artifacts/curated-routes', { recursive: true });
  const project = await mkdtemp(resolve('artifacts/curated-routes/site-'));
  await mkdir(resolve(project, 'docs'));
  await writeFile(resolve(project, 'docs/index.md'), '# Home\n');
  await writeFile(resolve(project, 'package.json'), JSON.stringify({ bijux: { docs: {
    redirects: [{ from: 'old.md', to: 'older.md' }, { from: 'older.md', to: 'old.md' }],
  } } }));
  await assert.rejects(planSite(project), /redirect target is missing/);
  await writeFile(resolve(project, 'package.json'), JSON.stringify({ bijux: { docs: {
    redirects: [{ from: 'old.md', to: 'index.md#removed' }],
  } } }));
  await assert.rejects(planSite(project), /redirect heading is missing/);
});
