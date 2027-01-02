import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { reconcile } from '../tooling/verification/reconcile.ts';

const head = 'a'.repeat(40); const repo = 1494041149;
const producer = { id: 42, path: '.github/workflows/mkdocs-unit.yml', event: 'pull_request',
  head_sha: head, head_branch: 'feature', repository: { id: repo }, head_repository: { id: repo },
  run_attempt: 2, status: 'completed', updated_at: '2027-01-01T12:00:00Z' };
const verdict = { id: 51, path: '.github/workflows/verify.yml', event: 'pull_request',
  head_sha: head, head_branch: 'feature', repository: { id: repo }, head_repository: { id: repo },
  run_attempt: 1, status: 'completed', conclusion: 'success', check_suite_id: 71 };
const job = { id: 81, name: 'verify', run_id: 51, head_sha: head, status: 'completed', started_at: '2027-01-01T11:00:00Z' };
const check = { id: 81, name: 'verify', head_sha: head, app: { id: 15368 }, check_suite: { id: 71 } };
const historyKey = `actions/workflows/verify.yml/runs?head_sha=${head}&event=pull_request&per_page=100`;
const producerKey = `actions/workflows/mkdocs-unit.yml/runs?head_sha=${head}&event=pull_request&per_page=100`;
const data = () => ({ 'actions/runs/42': structuredClone(producer), [producerKey]: { total_count: 1, workflow_runs: [structuredClone(producer)] },
  [historyKey]: { total_count: 1, workflow_runs: [structuredClone(verdict)] },
  'actions/runs/51/attempts/1/jobs?per_page=100': { total_count: 1, jobs: [structuredClone(job)] }, 'check-runs/81': structuredClone(check) });
const event = (action = 'completed') => ({ action, repository: { id: repo }, workflow_run: structuredClone(producer) });
const receipt = (attempt = 1) => ({ schema: 1, head, mkdocs: true, unit_run: 42, unit_attempt: attempt });

test('a changed producer attempt reruns only the authenticated verdict job', () => {
  const calls: number[] = []; const values = data();
  assert.equal(reconcile(path => values[path], event(), () => receipt(), id => calls.push(id)), 'verdict rerun requested');
  assert.deepEqual(calls, [81]);
  assert.equal(reconcile(path => values[path], event(), () => receipt(2), id => calls.push(id)), 'producer already observed');
  assert.deepEqual(calls, [81]);
  values['actions/runs/42'].status = 'in_progress';
  assert.equal(reconcile(path => values[path], event('in_progress'), () => receipt(2), id => calls.push(id)), 'verdict rerun requested');
});

test('unselected work and a running verdict do not trigger a redundant rerun', () => {
  const values = data(); const rerun = () => assert.fail('unexpected rerun');
  assert.equal(reconcile(path => values[path], event(), () => ({ schema: 1, head, mkdocs: false }), rerun), 'producer not selected');
  values[historyKey].workflow_runs[0].status = 'in_progress';
  assert.equal(reconcile(path => values[path], event(), () => receipt(), rerun), 'verdict already running');
});

test('foreign identities and superseded producer events cannot trigger a rerun', () => {
  const values = data(); const rerun = () => assert.fail('unexpected rerun');
  const foreign = event(); foreign.repository.id = 3;
  assert.throws(() => reconcile(path => values[path], foreign, () => receipt(), rerun));
  values['actions/runs/42'].run_attempt = 3;
  assert.equal(reconcile(path => values[path], event(), () => receipt(), rerun), 'superseded producer attempt');
  values['actions/runs/42'].run_attempt = 2;
  values[producerKey] = { total_count: 2, workflow_runs: [structuredClone(producer), { ...producer, id: 43 }] };
  assert.equal(reconcile(path => values[path], event(), () => receipt(), rerun), 'superseded producer run');
  values[producerKey] = { total_count: 1, workflow_runs: [structuredClone(producer)] };
  values['check-runs/81'].app.id = 3;
  assert.throws(() => reconcile(path => values[path], event(), () => receipt(), rerun));
});

test('missing observation causes a rerun, but a failure after the producer finished is not retried in a loop', () => {
  const values = data(); const calls: number[] = [];
  assert.equal(reconcile(path => values[path], event(), () => { throw new Error('unavailable'); }, id => calls.push(id)),
    'verdict rerun requested');
  values[historyKey].workflow_runs[0].conclusion = 'failure';
  values['actions/runs/51/attempts/1/jobs?per_page=100'].jobs[0].started_at = '2027-01-01T12:01:00Z';
  assert.equal(reconcile(path => values[path], event(), () => receipt(), id => calls.push(id)), 'completed failure already observed');
  assert.deepEqual(calls, [81]);
});

test('the coordinator checks out trusted default-branch code and grants only the required permissions', () => {
  const parser = 'require "psych"; require "json"; puts JSON.generate(Psych.safe_load(File.read(ARGV[0]), aliases: true))';
  const workflow = JSON.parse(execFileSync('ruby', ['-e', parser, '.github/workflows/reconcile-verdict.yml'], { encoding: 'utf8' }));
  assert.deepEqual(workflow.permissions, {});
  assert.deepEqual(workflow.jobs.reconcile.permissions, { contents: 'read', actions: 'write', checks: 'read' });
  assert.equal(workflow.jobs.reconcile.steps[0].with.ref, '${{ github.sha }}');
  assert.equal(workflow.jobs.reconcile.steps[0].with['persist-credentials'], false);
});
