import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { collect, outcomes, ownership, workloads } from '../tooling/verification-plan.ts';

test('v1 and v2 changes retain their own work; shared and unknown changes retain both', () => {
  assert.deepEqual(ownership(['v1/Dockerfile', 'CHANGELOG.md']), { node: false, mkdocs: true, reason: 'complete diff owned by independent engine roots' });
  assert.equal(ownership(['v2/packages/core/src/index.ts']).node, true);
  assert.equal(ownership(['v2/packages/core/src/index.ts']).mkdocs, false);
  for (const path of ['tooling/verification-plan.ts', '.github/workflows/verify.yml', 'v1/unexpected path', 'README.md', 'LICENSE']) assert.deepEqual([ownership([path]).node, ownership([path]).mkdocs], [true, true]);
  assert.deepEqual([ownership(['CHANGELOG.md']).node, ownership(['CHANGELOG.md']).mkdocs], [false, false]);
  assert.deepEqual([ownership(['v1/a'], true).node, ownership(['v1/a'], true).mkdocs], [true, true]);
});

test('all required physical step outcomes must match the independently selected owner', () => {
  for (const line of Object.keys(workloads) as (keyof typeof workloads)[]) {
    const expected = Object.fromEntries(workloads[line].map(name => [name, { outcome: 'success' }]));
    outcomes({ node: true, mkdocs: true }, line, expected);
    for (const failure of ['failure', 'cancelled', 'skipped', undefined]) {
      const changed = structuredClone(expected); changed[workloads[line][0]!] = { outcome: failure as string };
      assert.throws(() => outcomes({ node: true, mkdocs: true }, line, changed));
    }
    assert.throws(() => outcomes({ node: false, mkdocs: false }, line, expected));
    outcomes({ node: false, mkdocs: false }, line, Object.fromEntries(workloads[line].map(name => [name, { outcome: 'skipped' }])));
  }
});

test('real Git rename/deletion membership and missing baseline remain conservative', async () => {
  const parent = fileURLToPath(new URL('../artifacts/verification-planning/', import.meta.url)); await mkdir(parent, { recursive: true }); const root = await mkdtemp(resolve(parent, 'consumer-'));
  const git = (...args: string[]) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).trim();
  git('init', '--quiet'); await mkdir(resolve(root, 'v1')); await writeFile(resolve(root, 'v1/input'), 'original'); git('add', 'v1'); git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--quiet', '-m', 'original source'); const base = git('rev-parse', 'HEAD');
  await mkdir(resolve(root, 'v2')); git('mv', 'v1/input', 'v2/input'); git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--quiet', '-m', 'move source'); const head = git('rev-parse', 'HEAD');
  const plan = collect(root, base, head); assert.deepEqual(plan.paths, ['v1/input', 'v2/input']); assert.equal(plan.node, true); assert.equal(plan.mkdocs, true);
  assert.equal(collect(root, '0'.repeat(40), head).node, true); assert.equal(collect(root, '0'.repeat(40), head).mkdocs, true); assert.throws(() => collect(root, base, base));
  await writeFile(resolve(root, 'v2/input'), 'changed outside commit'); assert.throws(() => collect(root, base, head), /not clean/);
});

test('aggregate rejects substituted plans and validates the synthetic merge independently', async () => {
  const parent = fileURLToPath(new URL('../artifacts/verification-planning/', import.meta.url)); await mkdir(parent, { recursive: true }); const root = await mkdtemp(resolve(parent, 'aggregate-'));
  const git = (...args: string[]) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).trim();
  git('init', '--quiet'); await writeFile(resolve(root, 'CHANGELOG.md'), 'before'); git('add', '.'); git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--quiet', '-m', 'before'); const base = git('rev-parse', 'HEAD');
  await mkdir(resolve(root, 'v1')); await writeFile(resolve(root, 'v1/input'), 'owned'); git('add', '.'); git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--quiet', '-m', 'owned'); const head = git('rev-parse', 'HEAD');
  const source = fileURLToPath(new URL('../tooling/verification-plan.ts', import.meta.url)); const output = resolve(parent, 'aggregate-' + head + '.json');
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => key !== 'GITHUB_OUTPUT')), BIJUX_UI_BASE_SHA: base, BIJUX_UI_HEAD_SHA: head, BIJUX_UI_CHECKOUT_SHA: head, BIJUX_UI_FORCE_FULL: 'false', BIJUX_UI_STEPS: JSON.stringify(Object.fromEntries(workloads.node.map(name => [name, { outcome: 'skipped' }]))) };
  execFileSync(process.execPath, [source, 'plan', output], { cwd: root, env });
  execFileSync(process.execPath, [source, 'verify', output, 'node'], { cwd: root, env });
  const plan = collect(root, base, head); await writeFile(output, JSON.stringify({ ...plan, mkdocs: false }));
  assert.notEqual(spawnSync(process.execPath, [source, 'verify', output, 'node'], { cwd: root, env }).status, 0);
  const merge = execFileSync('git', ['-C', root, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit-tree', git('rev-parse', 'HEAD^{tree}'), '-p', base, '-p', head, '-m', 'synthetic merge'], { encoding: 'utf8' }).trim();
  git('checkout', '--quiet', '--detach', merge); assert.equal(collect(root, base, head, false, merge).checkout, merge); assert.throws(() => collect(root, head, head, false, merge), /merge parents/);
});
