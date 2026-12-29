import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { buildSite, checkSite } from '@bijux/ui-core';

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
