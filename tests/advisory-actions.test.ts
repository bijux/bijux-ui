import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import test from 'node:test';
import { inspect, selected, uses, versions } from '../tooling/advisories/actions.ts';

const identity = 'actions/checkout@d23441a48e516b6c34aea4fa41551a30e30af803';
test('all current workflow action forms are admitted and complete', async () => {
  const paths = (await readdir('.github/workflows')).filter(path => path.endsWith('.yml'));
  for (const path of paths) for (const value of uses(await readFile('.github/workflows/' + path, 'utf8'))) assert.ok(versions(value));
  assert.ok(selected(paths, 'mkdocs').includes('mkdocs-unit.yml'));
  assert.ok(selected(paths, 'mkdocs').includes('mkdocs-browser.yml'));
  assert.ok(selected(paths, 'mkdocs').includes('reconcile-verdict.yml'));
  assert.ok(selected(paths, 'node').includes('reconcile-verdict.yml'));
  assert.ok(selected(paths, 'mkdocs').includes('deploy-documentation.yml'));
  assert.ok(!selected(paths, 'mkdocs').includes('candidate.yml'));
  assert.throws(() => selected([...paths, 'unknown.yml'], 'mkdocs'));
});
test('unhandled aliases, escaped keys, flow mappings, local actions and mutable refs refuse', () => {
  for (const value of ["'uses': " + identity, '{uses: ' + identity + '}', 'uses: *pinned', 'uses: ./local', 'uses: actions/checkout@main', 'uses: actions/checkout@v6', '<<: *steps', '? uses', 'uses: &pinned ' + identity]) assert.throws(() => uses(value), value);
  assert.deepEqual(uses('run: |\n  uses: arbitrary@main\n- uses: ' + identity), [identity]);
  assert.throws(() => uses('uses: |\n  ' + identity));
});
test('fresh action version identity and complete advisory pages are required', () => {
  const calls: string[] = [];
  const observe = (path: string) => { calls.push(path); return path.includes('/git/') ? { object: { type: 'commit', sha: identity.split('@')[1] } } : []; };
  assert.equal(inspect(identity, observe).disposition, 'eligible'); assert.equal(calls.length, 2);
  assert.throws(() => inspect(identity, () => ({ object: { type: 'commit', sha: 'b'.repeat(40) } })));
  assert.throws(() => inspect(identity, path => path.includes('/git/') ? observe(path) : null));
  const advisory = { ghsa_id: 'GHSA-fixture', severity: 'high', withdrawn_at: null, vulnerabilities: [{ package: { ecosystem: 'actions', name: 'actions/checkout' } }] };
  assert.equal(inspect(identity, path => path.includes('/git/') ? observe(path) : [advisory]).disposition, 'held');
  assert.throws(() => inspect(identity, path => path.includes('/git/') ? observe(path) : Array(100).fill(advisory)), /incomplete/);
  assert.throws(() => inspect(identity, path => path.includes('/git/') ? observe(path) : [{ ...advisory, vulnerabilities: [] }]));
});
