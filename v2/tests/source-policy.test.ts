import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { mkdir, mkdtemp, readFile, readlink, symlink, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { sourceViolation } from '../tooling/source-policy.js';
import { checkCoreOutput } from '../tooling/output-integrity.js';

const bytes = (value: string): Uint8Array => new TextEncoder().encode(value);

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
  assert.match(command.stderr, /forbidden first-party source extension/);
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

test('detects stale core output without removing it', async () => {
  await mkdir('artifacts/output-integrity-tests', { recursive: true });
  const root = await mkdtemp(resolve('artifacts/output-integrity-tests/check-'));
  const source = resolve(root, 'src');
  const output = resolve(root, 'dist');
  await mkdir(resolve(source, 'domain'), { recursive: true });
  await mkdir(resolve(output, 'domain'), { recursive: true });
  await writeFile(resolve(source, 'domain/current.ts'), 'export const value = 1;\n');
  await writeFile(resolve(output, 'domain/current.js'), 'export const value = 1;\n');
  await checkCoreOutput(source, output);
  const stale = resolve(output, 'old.js');
  await writeFile(stale, 'preserve this file\n');
  await assert.rejects(checkCoreOutput(source, output), /stale or unexpected core output: old\.js/);
  assert.equal(await readFile(stale, 'utf8'), 'preserve this file\n');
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
