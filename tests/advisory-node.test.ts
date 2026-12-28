import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import test from 'node:test';
import { browserInventory, eligible, requiredScopes } from '../tooling/advisories/node-contract.ts';
import { admit } from '../tooling/advisories/node.ts';
const source = 'a'.repeat(40); const image = 'sha256:' + 'b'.repeat(64); const now = Date.parse('2026-12-28T12:00:00Z');
const retained = ['ghcr.io/bijux/bijux-ui@sha256:' + 'c'.repeat(64)];
const report = () => ({ schema: 1, line: 'node', source, image_id: image, build_image_id: 'sha256:' + 'd'.repeat(64), observed_at: new Date(now).toISOString(), required_scopes: requiredScopes,
  coverage: 'complete', disposition: 'eligible', errors: {}, scopes: Object.fromEntries(requiredScopes.map(name => [name, { source, disposition: 'eligible', observed_at: new Date(now).toISOString(), scanned_at: new Date(now).toISOString(), database: { built: new Date(now).toISOString() } }])),
  retained_releases: Object.fromEntries(retained.map(name => [name, { source, disposition: 'eligible', observed_at: new Date(now).toISOString(), scanned_at: new Date(now).toISOString(), database: { built: new Date(now).toISOString() } }])) });

test('Node promotion requires exact complete fresh source and image coverage', () => {
  eligible(report(), source, image, now, retained);
  for (const mutate of [
    (value: any) => { value.source = 'd'.repeat(40); }, (value: any) => { value.image_id = 'sha256:' + 'd'.repeat(64); },
    (value: any) => { value.observed_at = new Date(now - 86_400_001).toISOString(); }, (value: any) => { value.observed_at = new Date(now + 1).toISOString(); },
    (value: any) => { delete value.scopes['build-image']; }, (value: any) => { value.scopes['runtime-image'].disposition = 'held'; },
    (value: any) => { value.errors.actions = 'unavailable'; }, (value: any) => { value.required_scopes = ['runtime-image']; },
    (value: any) => { value.scopes['build-image'].database.built = new Date(now - 86_400_001).toISOString(); },
    (value: any) => { value.scopes.actions.source = 'd'.repeat(40); },
    (value: any) => { value.retained_releases = {}; }, (value: any) => { value.retained_releases[retained[0]!].disposition = 'held'; },
  ]) { const value = report(); mutate(value); assert.throws(() => eligible(value, source, image, now, retained)); }
});

const inventory = () => {
  const bundles: Record<string, any> = {}; const runtime: Record<string, string> = {};
  for (const kind of ['diagram', 'search', 'redirect', 'codeCopy']) {
    const file = kind.toLowerCase() + '-runtime.js'; runtime[file] = 'a'.repeat(64);
    bundles[kind] = { schema: 1, file, format: kind === 'redirect' ? 'iife' : 'esm', output_sha256: runtime[file], metafile: { inputs: {
      ['packages/core/src/browser/' + kind + '.ts']: {}, 'node_modules/mermaid/dist/mermaid.js': {},
    } } };
  }
  return { lock: { lockfileVersion: 3, packages: { '': {}, 'node_modules/mermaid': { version: '12.4.1', dev: true } } }, bundles, runtime };
};
test('browser coverage binds every actual bundle to resolved build dependencies and runtime bytes', () => {
  const value = inventory(); assert.equal(browserInventory(value).dependencies[0].version, '12.4.1');
  for (const mutate of [
    (item: any) => { delete item.bundles.search; }, (item: any) => { item.runtime['diagram-runtime.js'] = 'b'.repeat(64); },
    (item: any) => { item.bundles.redirect.format = 'esm'; }, (item: any) => { delete item.lock.packages['node_modules/mermaid']; },
    (item: any) => { item.bundles.search.metafile.inputs['external/source.js'] = {}; },
    (item: any) => { item.bundles.search.metafile.inputs['node_modules/astro/dist/index.js'] = {}; },
  ]) { const item = inventory(); mutate(item); assert.throws(() => browserInventory(item)); }
});

test('original advisory receipt bytes and retained catalogue remain required at admission', async () => {
  const parent = resolve('artifacts/advisory-controls'); await mkdir(parent, { recursive: true }); const directory = await mkdtemp(resolve(parent, 'node-admission-'));
  const path = resolve(directory, 'receipt.json'); const catalogueBytes = await readFile(new URL('../tooling/advisories/node-releases.json', import.meta.url));
  const catalogue = JSON.parse(catalogueBytes.toString()); const value: any = report();
  value.catalogue_sha256 = createHash('sha256').update(catalogueBytes).digest('hex');
  value.retained_releases = Object.fromEntries(catalogue.releases.map((item: any) => [item.image, { source: item.source, disposition: 'eligible', scanned_at: new Date(now).toISOString(), database: { built: new Date(now).toISOString() } }]));
  const bytes = JSON.stringify(value); await writeFile(path, bytes); const sha = createHash('sha256').update(bytes).digest('hex');
  await admit(path, sha, source, image, now);
  await assert.rejects(admit(path, sha, source, image, now + 86_400_001));
  await writeFile(path, bytes + '\n'); await assert.rejects(admit(path, sha, source, image, now));
  value.catalogue_sha256 = 'f'.repeat(64); const changed = JSON.stringify(value); await writeFile(path, changed);
  await assert.rejects(admit(path, createHash('sha256').update(changed).digest('hex'), source, image, now));
});

test('continuing Node collection is manual or scheduled and has no publishing permissions', async () => {
  const { parse } = createRequire(resolve('v2/package.json'))('yaml') as { parse: (text: string) => any };
  const workflow = parse(await readFile('.github/workflows/node-advisories.yml', 'utf8'));
  assert.deepEqual(Object.keys(workflow.on).sort(), ['schedule', 'workflow_dispatch']);
  assert.deepEqual(workflow.permissions, { contents: 'read' });
  const job = workflow.jobs.advisories;
  assert.equal(job.if, "github.repository_id == '1494041149' && github.repository_owner_id == '222414480' && github.ref == 'refs/heads/main'");
  assert.equal(job.permissions, undefined);
  const prepare = job.steps.findIndex((step: any) => step.run === 'node tooling/prepare-artifacts.ts' && step['working-directory'] === 'v2');
  const collect = job.steps.findIndex((step: any) => typeof step.run === 'string' && step.run.includes('advisories/node.ts collect'));
  assert.ok(prepare >= 0 && prepare < collect, 'the physical artifact root and public v2 link exist before package collection');
  assert.ok(job.steps.every((step: any) => !step.uses || /@[a-f0-9]{40}$/.test(step.uses)));
  assert.ok(job.steps.every((step: any) => !step.run || !/docker (?:push|login)|imagetools create/.test(step.run)));
  const scanner = job.steps.find((step: any) => step.id === 'scanner');
  assert.equal(scanner.with['cache-db'], 'false');
});
