import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { mkdir, mkdtemp, readFile, readlink, symlink, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fixtureViolations, sourceViolation } from '../tooling/source-policy.js';

const bytes = (value: string): Uint8Array => new TextEncoder().encode(value);

test('source ownership permits inert examples and refuses unlisted implementation languages', () => {
  assert.equal(sourceViolation('v2/examples/python/example.py', bytes('print("documentation example")\n')), undefined);
  assert.ok(sourceViolation('v2/packages/core/src/native.zig', bytes('pub fn native() void {}\n')));
  assert.equal(sourceViolation('v2/packages/core/src/new-module.ts', bytes('export const value = 1;\n')), undefined);
});

test('rejects first-party executable source in other languages, including hidden paths', () => {
  for (const path of ['scripts/legacy.py', '.github/hidden.js', 'test.cjs', 'run.sh', 'view.vue']) {
    assert.ok(sourceViolation(path, bytes('content')), path);
  }
});

test('rejects disguised shebangs and accepts TypeScript and native styles', () => {
  assert.ok(sourceViolation('tooling/runner', bytes('#!/bin/sh\necho hello\n')));
  assert.equal(sourceViolation('tooling/runner.ts', bytes('#!/usr/bin/env node\n')), undefined);
  assert.equal(sourceViolation('styles/theme.css', bytes('body { color: black; }')), undefined);
  assert.equal(sourceViolation('assets/logo.svg', bytes('<svg/>')), undefined);
});

test('keeps the MkDocs line separate from the TypeScript source policy', () => {
  assert.equal(sourceViolation('v1/shared/bijux-docs/scripts/shell.js', bytes('content')), undefined);
  assert.equal(sourceViolation('v1/tests/bijux-docs/test_shell.py', bytes('content')), undefined);
  assert.ok(sourceViolation('v2/tooling/legacy.py', bytes('content')));
  assert.ok(sourceViolation('v2/.github/hidden.js', bytes('content')));
});

test('the compiled policy command rejects tracked forbidden source', async () => {
  await mkdir('artifacts/source-policy-tests', { recursive: true });
  const repository = await mkdtemp(resolve('artifacts/source-policy-tests/repository-'));
  assert.equal(spawnSync('git', ['init', '--quiet', repository]).status, 0);
  await writeFile(resolve(repository, 'forbidden.py'), 'print("not TypeScript")\n');
  assert.equal(spawnSync('git', ['-C', repository, 'add', 'forbidden.py']).status, 0);
  const command = spawnSync(process.execPath, [resolve('artifacts/build/tooling/source-policy.js')], { cwd: repository, encoding: 'utf8' });
  assert.notEqual(command.status, 0);
  assert.match(command.stderr, /unclassified first-party implementation/);
});

test('inert fixtures require exact original-byte and immutable source membership', () => {
  const path = 'v2/tests/fixtures/imported/example.py'; const content = bytes('print("fixture")\n');
  const entry = { path, sha256: createHash('sha256').update(content).digest('hex'), license: 'MIT', source: 'https://github.com/example/project/blob/' + 'a'.repeat(40) + '/example.py' };
  const files = new Map([[path, content]]);
  assert.ok(fixtureViolations(files).length);
  files.set('v2/tests/fixtures/imported/manifest.json', bytes(JSON.stringify({ schema: 1, files: [entry] })));
  assert.deepEqual(fixtureViolations(files), []);
  files.set(path, bytes('changed')); assert.ok(fixtureViolations(files).length);
  files.set(path, content); files.set('v2/tests/fixtures/imported/extra.py', content); assert.ok(fixtureViolations(files).length);
  assert.ok(sourceViolation(path, content, '100755'));
  assert.ok(sourceViolation('v2/tests/fixtures/imported/source.test.ts', bytes('export const data = 1;')), 'inert fixture cannot enter automatic test compilation/discovery');
  assert.ok(sourceViolation('v2/examples/python/example.py', bytes('#!/usr/bin/python\n')));
});

test('the source command refuses executable inert examples and linked source before reading it', async () => {
  await mkdir('artifacts/source-policy-tests', { recursive: true });
  const repository = await mkdtemp(resolve('artifacts/source-policy-tests/modes-'));
  assert.equal(spawnSync('git', ['init', '--quiet', repository]).status, 0);
  await mkdir(resolve(repository, 'v2/examples'), { recursive: true });
  await writeFile(resolve(repository, 'v2/examples/inert.py'), 'print("example")\n');
  assert.equal(spawnSync('git', ['-C', repository, 'add', '.']).status, 0);
  const run = () => spawnSync(process.execPath, [resolve('artifacts/build/tooling/source-policy.js')], { cwd: repository, encoding: 'utf8' });
  assert.equal(run().status, 0);
  assert.equal(spawnSync('git', ['-C', repository, 'update-index', '--chmod=+x', 'v2/examples/inert.py']).status, 0);
  assert.match(run().stderr, /inert example or fixture cannot be executable/);
  assert.equal(spawnSync('git', ['-C', repository, 'update-index', '--chmod=-x', 'v2/examples/inert.py']).status, 0);
  await symlink('/unavailable/source', resolve(repository, 'v2/examples/linked.py'));
  assert.equal(spawnSync('git', ['-C', repository, 'add', '.']).status, 0);
  assert.match(run().stderr, /regular tracked files/);
});

test('prepares repository artifacts without replacing an existing path', async () => {
  await mkdir('artifacts/source-policy-tests', { recursive: true });
  const parent = await mkdtemp(resolve('artifacts/source-policy-tests/artifacts-'));
  const project = resolve(parent, 'v2');
  await mkdir(project);
  const script = resolve('tooling/prepare-artifacts.ts');
  const run = () => spawnSync(process.execPath, [script], { cwd: project, encoding: 'utf8' });
  assert.equal(run().status, 0);
  assert.equal(await readlink(resolve(project, 'artifacts')), '../artifacts/v2');
  assert.equal(run().status, 0);
  const other = resolve(parent, 'other');
  await mkdir(other);
  await writeFile(resolve(other, 'artifacts'), 'preserve');
  const blocked = spawnSync(process.execPath, [script], { cwd: other, encoding: 'utf8' });
  assert.notEqual(blocked.status, 0);
  assert.equal(await readFile(resolve(other, 'artifacts'), 'utf8'), 'preserve');
});

test('rejects a linked repository artifact destination', async () => {
  await mkdir('artifacts/source-policy-tests', { recursive: true });
  const parent = await mkdtemp(resolve('artifacts/source-policy-tests/linked-'));
  const project = resolve(parent, 'v2');
  const external = resolve(parent, 'external');
  await mkdir(project);
  await mkdir(external);
  await mkdir(resolve(parent, 'artifacts'));
  await writeFile(resolve(external, 'preserve'), 'original');
  await symlink(external, resolve(parent, 'artifacts/v2'));
  const run = spawnSync(process.execPath, [resolve('tooling/prepare-artifacts.ts')], { cwd: project, encoding: 'utf8' });
  assert.notEqual(run.status, 0);
  assert.equal(await readFile(resolve(external, 'preserve'), 'utf8'), 'original');
  await assert.rejects(readlink(resolve(project, 'artifacts')));

  const another = await mkdtemp(resolve('artifacts/source-policy-tests/linked-root-'));
  await mkdir(resolve(another, 'v2'));
  await symlink(external, resolve(another, 'artifacts'));
  const blocked = spawnSync(process.execPath, [resolve('tooling/prepare-artifacts.ts')], { cwd: resolve(another, 'v2'), encoding: 'utf8' });
  assert.notEqual(blocked.status, 0);
  assert.equal(await readFile(resolve(external, 'preserve'), 'utf8'), 'original');
});

test('discovers new unit tests and fails when their compiled output is missing or failing', async () => {
  await mkdir('artifacts/test-discovery', { recursive: true });
  const project = await mkdtemp(resolve('artifacts/test-discovery/consumer-'));
  await mkdir(resolve(project, 'tests/security'), { recursive: true });
  await mkdir(resolve(project, 'artifacts/build/tests/security'), { recursive: true });
  await writeFile(resolve(project, 'tests/security/new.test.ts'), '// test source\n');
  const script = resolve('tooling/test.ts');
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const run = () => spawnSync(process.execPath, [script], { cwd: project, encoding: 'utf8', env });
  const missing = run();
  assert.notEqual(missing.status, 0);
  assert.match(missing.stderr, /compiled test is missing/);
  await writeFile(resolve(project, 'artifacts/build/tests/security/new.test.js'), 'throw new Error("deliberate discovery failure");\n');
  const failing = run();
  assert.notEqual(failing.status, 0);
  assert.match(failing.stdout + failing.stderr, /deliberate discovery failure/);
  await writeFile(resolve(project, 'artifacts/build/tests/security/new.test.js'), 'console.log("discovered test passed");\n');
  const passing = run();
  assert.equal(passing.status, 0, passing.stderr);
  assert.match(passing.stdout, /discovered test passed/);
});
