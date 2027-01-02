import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { qualifyCandidate } from '../tooling/verification/candidate.ts';
import { verdictArtifact } from '../tooling/verification/observe.ts';

const source = 'a'.repeat(40); const repo = 1494041149;
const common = { head_sha: source, head_branch: 'main', event: 'push', repository: { id: repo }, head_repository: { id: repo },
  status: 'completed', conclusion: 'success', run_attempt: 1 };
const run = (id: number, file: string, suite: number) => ({ ...common, id, path: `.github/workflows/${file}`, check_suite_id: suite });
const job = (id: number, name: string, runId: number, steps: any[] = [], conclusion = 'success') =>
  ({ id, name, run_id: runId, run_attempt: 1, head_sha: source, status: 'completed', conclusion, steps });
const check = (item: any, suite: number) => ({ id: item.id, name: item.name, head_sha: source, status: 'completed',
  conclusion: 'success', app: { id: 15368 }, check_suite: { id: suite } });
const passed = (name: string) => ({ name, status: 'completed', conclusion: 'success' });

test('verdict receipt selects the immutable current attempt and rejects missing or duplicate evidence', () => {
  const root = resolve('artifacts/verification'); mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(resolve(root, 'receipt-test-'));
  writeFileSync(resolve(directory, 'required-evidence.json'), JSON.stringify({ schema: 1, head: source }));
  execFileSync('zip', ['-q', 'receipt.zip', 'required-evidence.json'], { cwd: directory });
  const archive = readFileSync(resolve(directory, 'receipt.zip'));
  const item = { id: 8, name: 'ui-required-verification-observation-2', expired: false, size_in_bytes: archive.length };
  const select = (artifacts: any[]) => verdictArtifact(() => ({ total_count: artifacts.length, artifacts }), () => archive,
    { id: 1, run_attempt: 2 });
  assert.equal(select([item]).head, source);
  assert.throws(() => select([{ ...item, name: 'ui-required-verification-observation-1' }]));
  assert.throws(() => select([{ ...item, expired: true }]));
  assert.throws(() => select([item, item]));
  writeFileSync(resolve(directory, 'extra'), 'unexpected');
  execFileSync('zip', ['-q', 'receipt.zip', 'extra'], { cwd: directory });
  const extra = readFileSync(resolve(directory, 'receipt.zip'));
  assert.throws(() => verdictArtifact(() => ({ total_count: 1, artifacts: [item] }), () => extra, { id: 1, run_attempt: 2 }));
});

function fixture(): Record<string, any> {
  const verdict = run(1, 'verify.yml', 71); const browser = run(2, 'mkdocs-browser.yml', 72);
  const verify = job(11, 'verify', 1, [passed('Observe required UI verification'), passed('Retain required UI verification observation'), passed('Enforce required UI verification')]);
  const integration = job(12, 'integration', 1, [], 'skipped');
  const node = job(13, 'node', 1, [passed('Reconcile current engine execution')]);
  const plan = job(21, 'mkdocs / browser plan', 2); const fixtureJob = job(22, 'mkdocs / navigation fixtures', 2);
  const aggregate = job(23, 'mkdocs / navigation', 2);
  return { 'git/ref/heads/main': { object: { type: 'commit', sha: source } },
    [`actions/workflows/verify.yml/runs?head_sha=${source}&event=push&per_page=100`]: { total_count: 1, workflow_runs: [verdict] },
    [`actions/workflows/mkdocs-unit.yml/runs?head_sha=${source}&event=push&per_page=100`]: { total_count: 1, workflow_runs: [run(9, 'mkdocs-unit.yml', 79)] },
    'actions/runs/1/attempts/1/jobs?per_page=100': { total_count: 3, jobs: [verify, integration, node] }, 'check-runs/11': check(verify, 71), 'check-runs/13': check(node, 71),
    [`actions/workflows/mkdocs-browser.yml/runs?head_sha=${source}&event=push&per_page=100`]: { total_count: 1, workflow_runs: [browser] },
    [`actions/workflows/mkdocs-browser.yml/runs?head_sha=${source}&event=workflow_dispatch&per_page=100`]: { total_count: 0, workflow_runs: [] },
    'actions/runs/2/attempts/1/jobs?per_page=100': { total_count: 3, jobs: [plan, fixtureJob, aggregate] }, 'check-runs/23': check(aggregate, 72) };
}
const receipt = () => ({ status: 'passed', source_identity: { head: source }, producer_envelope: { source_head: source, workflow_run_id: '2', workflow_attempt: '1' },
  executed_cases: 1, renderer_controls: { status: 'passed' }, persisted_native_reader: { status: 'passed' },
  frontend_faults: { status: 'passed' }, publication_commands: { status: 'passed' } });
const execute = (data: Record<string, any>, value = receipt(), observation = {
  schema: 1, head: source, checkout: source, mkdocs: true,
  unit_run: 9, unit_attempt: 1, browser_run: 2, browser_attempt: 1,
}) => qualifyCandidate(path => data[path], () => Buffer.alloc(0), source,
  () => ({ producer: { job_name: 'mkdocs / navigation fixtures' } }), () => value,
  observed => assert.equal(observed, value), () => observation);

test('candidate refuses an observation from a different source or earlier producer attempt', () => {
  const data = fixture();
  const observation = { schema: 1, head: source, checkout: source, mkdocs: true,
    unit_run: 9, unit_attempt: 1, browser_run: 2, browser_attempt: 1 };
  assert.equal(execute(data, receipt(), observation).unit_run, 9);
  for (const value of [{ ...observation, head: 'b'.repeat(40) }, { ...observation, browser_attempt: 2 },
    { ...observation, browser_run: 99 }, { ...observation, unit_run: 0 }, { ...observation, unit_attempt: true }]) {
    assert.throws(() => execute(data, receipt(), value));
  }
  assert.throws(() => execute(data, receipt(), { ...observation, mkdocs: false }), /full browser qualification/);
});

test('candidate requires a current enforced verdict and complete browser evidence', () => {
  const data = fixture(); assert.equal(execute(data).browser_run, 2);
  for (const change of ['verdict-not-enforced', 'browser-missing', 'browser-failed', 'wrong-producer', 'node-failed', 'node-producer', 'stale-main']) {
    const value = structuredClone(data);
    if (change === 'verdict-not-enforced') value['actions/runs/1/attempts/1/jobs?per_page=100'].jobs[0].steps.pop();
    else if (change === 'browser-missing') { value['actions/runs/2/attempts/1/jobs?per_page=100'].jobs.pop(); value['actions/runs/2/attempts/1/jobs?per_page=100'].total_count--; }
    else if (change === 'browser-failed') value['actions/runs/2/attempts/1/jobs?per_page=100'].jobs[1].conclusion = 'failure';
    else if (change === 'node-failed') value['actions/runs/1/attempts/1/jobs?per_page=100'].jobs[2].conclusion = 'failure';
    else if (change === 'node-producer') value['check-runs/13'].app.id = 1;
    else if (change === 'wrong-producer') value['check-runs/23'].app.id = 1;
    else value['git/ref/heads/main'].object.sha = 'b'.repeat(40);
    assert.throws(() => execute(value), change);
  }
});

test('full-source browser dispatch must come from the owner', () => {
  const data = fixture(); const key = `actions/workflows/mkdocs-browser.yml/runs?head_sha=${source}&event=workflow_dispatch&per_page=100`;
  const dispatched = { ...run(3, 'mkdocs-browser.yml', 73), event: 'workflow_dispatch', actor: { id: 222414480 }, triggering_actor: { id: 222414480 } };
  data[key] = { total_count: 1, workflow_runs: [dispatched] };
  const jobs = structuredClone(data['actions/runs/2/attempts/1/jobs?per_page=100']);
  for (const item of jobs.jobs) { item.id += 10; item.run_id = 3; }
  data['actions/runs/3/attempts/1/jobs?per_page=100'] = jobs;
  data['check-runs/33'] = check(jobs.jobs[2], 73);
  const value = receipt(); value.producer_envelope.workflow_run_id = '3';
  assert.equal(execute(data, value).browser_run, 3);
  data[key].workflow_runs[0].triggering_actor.id = 1;
  assert.throws(() => execute(data, value));
});

test('a targeted verdict rerun retains only the original verified push exclusion', () => {
  const data = fixture(); const history = data[`actions/workflows/verify.yml/runs?head_sha=${source}&event=push&per_page=100`];
  history.workflow_runs[0].run_attempt = 2;
  const current = structuredClone(data['actions/runs/1/attempts/1/jobs?per_page=100'].jobs[0]);
  current.id = 14; current.run_attempt = 2;
  data['actions/runs/1/attempts/2/jobs?per_page=100'] = { total_count: 1, jobs: [current] };
  data['check-runs/14'] = check(current, 71);
  assert.equal(execute(data).verdict_attempt, 2);
  data['actions/runs/1/attempts/1/jobs?per_page=100'].jobs[1].conclusion = 'success';
  assert.throws(() => execute(data));
});

test('candidate admission refuses main moving during evidence collection', () => {
  const data = fixture(); let reads = 0;
  const read = (path: string) => {
    if (path === 'git/ref/heads/main' && ++reads === 2) return { object: { type: 'commit', sha: 'b'.repeat(40) } };
    return data[path];
  };
  assert.throws(() => qualifyCandidate(read, () => Buffer.alloc(0), source,
    () => ({ producer: { job_name: 'mkdocs / navigation fixtures' } }), () => receipt(), () => {},
    () => ({ schema: 1, head: source, checkout: source, mkdocs: true, unit_run: 9, unit_attempt: 1, browser_run: 2, browser_attempt: 1 })), /main.*changed|main.*move|current main/i);
});
