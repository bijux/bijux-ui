import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import test from 'node:test';
import { preflight, profile, qualify, release, report } from '../tooling/advisories/grype.ts';

const source = 'a'.repeat(40);
function available() {
  return { descriptor: { name: 'grype', version: profile.version,
    db: { status: { valid: true, built: '2026-12-28T00:00:00Z', from: 'https://grype.anchore.io/db?checksum=sha256%3A' + 'b'.repeat(64) } },
    configuration: { 'only-fixed': false, 'only-notfixed': false, 'vex-documents': [], ignore: [] } }, matches: [] } as any;
}
const now = Date.parse('2026-12-28T01:00:00Z');

test('closed immutable release requires all exact archive and checksum identities', () => {
  const value = { id: profile.release_id, tag_name: `v${profile.version}`, immutable: true, draft: false, prerelease: false,
    assets: [{ name: `grype_${profile.version}_checksums.txt`, digest: `sha256:${profile.checksums_sha256}`, size: 1468 },
      ...Object.values(profile.platforms).map((item: any) => ({ name: item.archive, digest: `sha256:${item.archive_sha256}`, size: item.archive_bytes }))] };
  release(value);
  for (const change of [{ immutable: false }, { id: 1 }, { tag_name: 'latest' }, { assets: value.assets.slice(1) }, { assets: [...value.assets, value.assets[0]] }]) assert.throws(() => release({ ...value, ...change }));
  const changed = structuredClone(value); changed.assets[1]!.digest = 'sha256:' + '0'.repeat(64); assert.throws(() => release(changed));
});

test('scanner preflight refuses changed release metadata before installer admission', async () => {
  const calls: string[] = [];
  await assert.rejects(preflight(path => { calls.push(path); return {}; }));
  assert.deepEqual(calls, [`repos/anchore/grype/releases/${profile.release_id}`]);
});

test('poisoned cached executable refuses before version command or owned output creation', async () => {
  const parent = resolve('artifacts/advisory-controls'); await mkdir(parent, { recursive: true });
  const directory = await mkdtemp(resolve(parent, 'poisoned-')); const input = resolve(directory, 'fake');
  await writeFile(input, '#!/bin/sh\ntouch executed\n', { mode: 0o700 });
  await assert.rejects(qualify(input, resolve(directory, 'qualified')), /executable changed/);
});

test('fresh complete snapshot distinguishes eligible from unresolved findings and warnings', () => {
  assert.equal(report(available(), source, '', now).disposition, 'eligible');
  const vendor = available(); vendor.descriptor.configuration.ignore = structuredClone(profile.builtin_ignores);
  assert.equal(report(vendor, source, '', now).disposition, 'eligible');
  for (const severity of ['Critical', 'High', 'Unknown']) {
    const value = available(); value.matches.push({ vulnerability: { id: 'CVE-fixture', severity }, artifact: { name: 'package', version: '1' } });
    assert.equal(report(value, source, '', now).disposition, 'held');
  }
  assert.equal(report(available(), source, 'catalog warning', now).disposition, 'held');
  const ignored = available(); ignored.ignoredMatches = [{}]; assert.equal(report(ignored, source, '', now).disposition, 'held');
});

test('missing, future, stale, filtered and malformed reports never become clean evidence', () => {
  const mutations = [
    (value: any) => { value.descriptor.db.status.valid = false; },
    (value: any) => { value.descriptor.db.status.built = '2026-12-26T00:00:00Z'; },
    (value: any) => { value.descriptor.db.status.built = '2026-12-29T00:00:00Z'; },
    (value: any) => { value.descriptor.configuration['only-fixed'] = true; },
    (value: any) => { value.descriptor.configuration['vex-documents'] = ['waiver']; },
    (value: any) => { value.descriptor.configuration.ignore = [{ package: { name: 'vulnerable' } }]; },
    (value: any) => { value.descriptor.version = 'latest'; },
    (value: any) => { value.matches = null; },
    (value: any) => { value.matches.push({}); },
  ];
  for (const mutate of mutations) { const value = available(); mutate(value); assert.throws(() => report(value, source, '', now)); }
});
