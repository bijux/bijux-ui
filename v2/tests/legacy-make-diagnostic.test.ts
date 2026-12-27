import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { runIsolated } from '../tooling/isolated-process.js';

test('legacy diagnostic refuses unpinned or non-isolated source before execution', async () => {
  const worktrees = resolve('artifacts/worktrees');
  const outputs = resolve('artifacts/legacy-diagnostic-tests');
  await mkdir(worktrees, { recursive: true });
  await mkdir(outputs, { recursive: true });
  const reference = await mkdtemp(resolve(worktrees, 'untrusted-reference-'));
  const output = resolve(outputs, `result-${Date.now()}-${process.pid}`);
  await writeFile(resolve(reference, 'Makefile'), 'all:\n\t@touch should-not-exist\n');
  execFileSync('git', ['init', '-q', reference]);
  execFileSync('git', ['-C', reference, 'add', 'Makefile']);
  execFileSync('git', ['-C', reference, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'fixture']);
  const run = (source: string) => spawnSync(process.execPath, ['tooling/legacy-make-diagnostic.ts', '--reference', source,
    '--node', process.execPath, '--python', process.execPath, '--output', output], { encoding: 'utf8', timeout: 15_000 });
  const unpinned = run(reference);
  assert.notEqual(unpinned.status, 0);
  assert.match(unpinned.stderr, /clean, fresh checkout of the pinned revision/);
  const saved = await readFile(resolve(output, 'report.json'), 'utf8');
  const report: unknown = JSON.parse(saved);
  assert.ok(typeof report === 'object' && report !== null && 'status' in report && report.status === 'blocked');
  assert.ok('results' in report && Array.isArray(report.results) && report.results.length === 2
    && report.results.every((item: unknown) => typeof item === 'object' && item !== null && 'status' in item && item.status === 'not-run'));
  const retry = run(reference);
  assert.notEqual(retry.status, 0);
  assert.equal(await readFile(resolve(output, 'report.json'), 'utf8'), saved);
  const outside = run(resolve('.'));
  assert.notEqual(outside.status, 0);
  assert.match(outside.stderr, /separate locations under artifacts/);
  await assert.rejects(stat(resolve(reference, 'should-not-exist')), { code: 'ENOENT' });
});

test('a timed out diagnostic terminates its descendant process group', { skip: process.platform === 'win32' }, async () => {
  await mkdir('artifacts/legacy-diagnostic-tests', { recursive: true });
  const output = await mkdtemp(resolve('artifacts/legacy-diagnostic-tests/process-'));
  const marker = resolve(output, 'survivor');
  const result = await runIsolated(process.execPath, [resolve('artifacts/build/tests/process-tree-fixture.js'), 'parent', marker],
    resolve('.'), process.env, 3_000, 8_388_608, 250);
  assert.equal(result.status, 'timeout');
  assert.match(result.log.toString('utf8'), /child-ready/);
  assert.ok(result.samples.some((sample) => sample.processes.length >= 2));
  assert.ok(result.samples.every((sample) => sample.processes.every((process) => !process.command.includes('/'))));
  await new Promise((done) => setTimeout(done, 2_500));
  await assert.rejects(stat(marker), { code: 'ENOENT' });
});

test('diagnostic output is bounded before it can fill the controller', { skip: process.platform === 'win32' }, async () => {
  const result = await runIsolated(process.execPath, [resolve('artifacts/build/tests/process-tree-fixture.js'), 'flood', 'unused'],
    resolve('.'), process.env, 3_000, 1_024);
  assert.equal(result.status, 'output-limit');
  assert.ok(result.log.length <= 1_024);
});
