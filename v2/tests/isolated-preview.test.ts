import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { buildSite } from '@bijux/ui-core';
import { previewIsolatedSite } from '@bijux/ui-cli/dist/isolated-preview.js';

const digest = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');
async function fixture(): Promise<{ project: string; root: string; manifest: string; sha: string }> {
  await mkdir('artifacts/isolated-preview-tests', { recursive: true });
  const project = await realpath(await mkdtemp(resolve('artifacts/isolated-preview-tests/site-')));
  await mkdir(resolve(project, 'docs')); await mkdir(resolve(project, 'bundle')); await mkdir(resolve(project, 'artifacts'));
  await writeFile(resolve(project, 'docs/index.md'), '# Preview\n\n<div id="isolated-map"></div>\n');
  const bytes = Buffer.from('<!doctype html><title>Map</title><script>window.probe=1</script>');
  await writeFile(resolve(project, 'bundle/map.html'), bytes);
  const manifest = resolve(project, 'manifest.json');
  const raw = Buffer.from(JSON.stringify({ files: [{ path:'docs/map.html', bytes:bytes.length, sha256:digest(bytes) }] }));
  await writeFile(manifest, raw); await buildSite(project, 'artifacts/site');
  return { project, root:resolve(project, 'bundle'), manifest, sha:digest(raw) };
}

test('isolated preview binds a verified page to an opaque sandbox and exact admitted bytes', async (context) => {
  const f = await fixture();
  const preview = await previewIsolatedSite(f.project, 'artifacts/site', f.root, f.manifest, f.sha, 'index.html', 'isolated-map', '/map.html', 0, 'Nordic & Evidence');
  context.after(() => { if (preview.server.listening) preview.server.close(); });
  const parent = await fetch(preview.url); const html = await parent.text();
  assert.equal(parent.status, 200); assert.match(html, /title="Nordic &amp; Evidence"/); assert.match(html, /sandbox="allow-scripts"/); assert.ok(!html.includes('allow-same-origin')); assert.match(html, /target="_blank" rel="noopener noreferrer"/);
  assert.match(parent.headers.get('content-security-policy') ?? '', /frame-src http:\/\/127\.0\.0\.1:/);
  assert.equal(parent.headers.get('x-robots-tag'), 'noindex, nofollow');
  const frame = await fetch(preview.assetOrigin + '/map.html');
  assert.equal(frame.status, 200); assert.equal(frame.headers.get('access-control-allow-origin'), '*');
  assert.match(frame.headers.get('content-security-policy') ?? '', /sandbox allow-scripts/);
  assert.ok((frame.headers.get('content-security-policy') ?? '').includes(`connect-src ${preview.assetOrigin};`));
  assert.equal(await frame.text(), '<!doctype html><title>Map</title><script>window.probe=1</script>');
  assert.equal((await fetch(preview.assetOrigin + '/unknown.js')).status, 404);
  await writeFile(resolve(f.project, 'artifacts/site/index.html'), 'tampered');
  assert.equal((await fetch(preview.url)).status, 404);
  const closed = new Promise<void>((done) => preview.assets.once('close', done));
  await new Promise<void>((done, fail) => preview.server.close((error) => error ? fail(error) : done()));
  await closed;
  await assert.rejects(fetch(preview.assetOrigin + '/map.html'));
});

test('isolated preview refuses stale manifests, altered assets, missing entries and missing markers', async () => {
  const f = await fixture();
  const start = (sha:string, marker='isolated-map', entry='/map.html') => previewIsolatedSite(f.project, 'artifacts/site', f.root, f.manifest, sha, 'index.html', marker, entry);
  await assert.rejects(start('0'.repeat(64)), /manifest differs/);
  await assert.rejects(start(f.sha, 'absent'), /exactly one/);
  await assert.rejects(start(f.sha, 'isolated-map', '/missing.html'), /not in the admitted/);
  const original = await readFile(resolve(f.root, 'map.html'));
  await writeFile(resolve(f.root, 'map.html'), Buffer.alloc(original.length, 120));
  await assert.rejects(start(f.sha), /differs/);
  assert.ok((await readFile(f.manifest)).length > 0);
});
