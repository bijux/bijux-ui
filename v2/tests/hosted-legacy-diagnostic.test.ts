import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { parse } from 'yaml';

const record = (value: unknown): Record<string, unknown> => {
  assert.ok(typeof value === 'object' && value !== null && !Array.isArray(value));
  return value as Record<string, unknown>;
};

test('hosted legacy diagnostic is manually dispatched with read-only access and retained results', async () => {
  const workflow = record(parse(await readFile('../.github/workflows/legacy-diagnostic.yml', 'utf8')) as unknown);
  assert.deepEqual(Object.keys(record(workflow.on)), ['workflow_dispatch']);
  assert.deepEqual(record(workflow.permissions), { contents: 'read' });
  const job = record(record(workflow.jobs).diagnostic);
  assert.equal(job.if, "github.repository == 'bijux/bijux-ui' && github.ref == 'refs/heads/main'");
  assert.equal(job['runs-on'], 'ubuntu-24.04');
  assert.ok(Array.isArray(job.steps));
  const steps = job.steps.map(record);
  assert.ok(steps.some((step) => step.run === 'node tooling/hosted-legacy-diagnostic.ts'));
  assert.ok(steps.filter((step) => typeof step.uses === 'string').every((step) => /@[a-f0-9]{40}$/.test(step.uses as string)));
  const upload = steps.find((step) => typeof step.uses === 'string' && step.uses.startsWith('actions/upload-artifact@'));
  assert.equal(upload?.if, 'always()');
  assert.match(String(record(upload?.with).path), /results\/report\.json/);
  assert.match(String(record(upload?.with).path), /results\/\*\.processes\.json/);
});

test('hosted diagnostic preserves existing evidence before starting any command', async () => {
  await mkdir('artifacts/hosted-diagnostic-tests', { recursive: true });
  const cwd = await mkdtemp(resolve('artifacts/hosted-diagnostic-tests/existing-'));
  const output = resolve(cwd, 'artifacts/hosted-legacy-diagnostic');
  await mkdir(output, { recursive: true });
  await writeFile(resolve(output, 'marker'), 'preserve');
  const result = spawnSync(process.execPath, [resolve('tooling/hosted-legacy-diagnostic.ts')], { cwd, encoding: 'utf8', timeout: 15_000 });
  assert.notEqual(result.status, 0);
  assert.equal(await readFile(resolve(output, 'marker'), 'utf8'), 'preserve');
});

test('a failed setup records the tests as not run', async () => {
  await mkdir('artifacts/hosted-diagnostic-tests', { recursive: true });
  const cwd = await mkdtemp(resolve('artifacts/hosted-diagnostic-tests/blocked-'));
  const result = spawnSync(process.execPath, [resolve('tooling/hosted-legacy-diagnostic.ts')],
    { cwd, env: { ...process.env, PATH: '' }, encoding: 'utf8', timeout: 15_000 });
  assert.notEqual(result.status, 0);
  const report = record(JSON.parse(await readFile(resolve(cwd, 'artifacts/hosted-legacy-diagnostic/setup.json'), 'utf8')) as unknown);
  assert.equal(report.cases, 'not-run');
  assert.equal(report.qualification, false);
  assert.ok(Array.isArray(report.steps));
  assert.equal(record(report.steps[0]).name, 'clone-reference');
});
