import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { labelConsumer, literalLabels } from './fixtures/navigation-labels.js';

const escape = (value: string): string => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');

for (const basePath of ['/', '/preview/']) for (const surface of ['navigation', 'all-pages']) {
  test(`public builds preserve literal ${surface} labels at ${basePath}`, async () => {
    const project = await labelConsumer(basePath);
    for (const command of ['build', 'check']) {
      const result = spawnSync(process.execPath, ['packages/cli/dist/index.js', command, '--project', project,
        command === 'build' ? '--output' : '--site', 'artifacts/site'], { encoding: 'utf8' });
      assert.equal(result.status, 0, result.stderr);
    }
    const site = resolve(project, 'artifacts/site');
    const home = await readFile(resolve(site, 'index.html'), 'utf8');
    const nested = await readFile(resolve(site, 'guide/page-0/index.html'), 'utf8');
    const index = await readFile(resolve(site, 'site-index.html'), 'utf8');
    for (const [number, label] of literalLabels.entries()) {
      if (surface === 'navigation') {
        assert.ok(home.includes(`<span>${escape(`Section ${label}`)}</span>`));
        assert.ok(home.includes(`<a href="guide/page-${number}/#%C3%A5lder-evidence">${escape(label)}</a>`));
        assert.ok(nested.includes(`<a href="${number === 0 ? '.' : `../page-${number}`}/#%C3%A5lder-evidence">${escape(label)}</a>`));
      } else assert.ok(index.includes(`<a href="guide/page-${number}/">${escape(label)}</a>`));
    }
    assert.ok(index.includes('Ordinary unlisted page'));
    for (const html of [home, nested, index]) {
      assert.equal(html.match(/<main id="bijux-main-content"/g)?.length, 1);
      assert.doesNotMatch(html, /<script>|<img |Hidden source|Excluded source/);
    }
  });
}
