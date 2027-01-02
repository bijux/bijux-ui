import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { generatedEvidence } from '../tooling/verification/generated.ts';
import { browserJob, browserReceipt, integrationJob, nodeVerdict, Pending, producer, selectedRun } from '../tooling/verification/required.ts';
import { browserPopulation, evaluate } from '../tooling/verification/observe.ts';

const head = 'a'.repeat(40); const checkout = 'b'.repeat(40);
const run = () => ({ id: 42, head_sha: head, head_branch: 'feature', event: 'pull_request',
  path: '.github/workflows/mkdocs-browser.yml', repository: { id: 1494041149 },
  head_repository: { id: 1494041149 }, status: 'completed', conclusion: 'success', run_attempt: 1, check_suite_id: 77 });
const receipt = () => ({ status: 'passed', source_identity: { head: checkout },
  producer_envelope: { source_head: checkout, workflow_run_id: '42', workflow_attempt: '1' }, executed_cases: 1,
  renderer_controls: { status: 'passed' }, persisted_native_reader: { status: 'passed' },
  frontend_faults: { status: 'passed' }, publication_commands: { status: 'passed' } });

test('only the required observer job receives Actions and checks read permissions', () => {
  const parser = 'require "psych"; require "json"; puts JSON.generate(Psych.safe_load(File.read(ARGV[0]), aliases: true))';
  const document = JSON.parse(execFileSync('ruby', ['-e', parser, '.github/workflows/verify.yml'], { encoding: 'utf8' }));
  assert.deepEqual(document.permissions, { contents: 'read' });
  assert.deepEqual(document.jobs.verify.permissions, { contents: 'read', actions: 'read', checks: 'read' });
  assert.equal(document.jobs.integration.permissions, undefined);
  assert.equal(document.jobs.node.permissions, undefined);
});

test('the stable verify job enforces both the observed result and retained evidence', () => {
  const parser = 'require "psych"; require "json"; puts JSON.generate(Psych.safe_load(File.read(ARGV[0]), aliases: true))';
  const document = JSON.parse(execFileSync('ruby', ['-e', parser, '.github/workflows/verify.yml'], { encoding: 'utf8' }));
  const step = document.jobs.verify.steps.find((item: any) => item.name === 'Enforce required UI verification');
  assert.equal(step.if, 'always()');
  assert.equal(step.env.NODE_RESULT, '${{ needs.node.result }}');
  assert.equal(step.env.OBSERVATION_RESULT, '${{ steps.required-observation.outcome }}');
  assert.equal(step.env.EVIDENCE_RESULT, '${{ steps.required-evidence.outcome }}');
  const evidence = document.jobs.verify.steps.find((item: any) => item.id === 'required-evidence');
  assert.equal(evidence.with.name, 'ui-required-verification-observation-${{ github.run_attempt }}');
  for (const name of ['NODE_RESULT', 'OBSERVATION_RESULT', 'EVIDENCE_RESULT']) assert.match(step.run, new RegExp(`\\$${name}.*success`));
});

test('bounded observation and browser concurrency preserve the required verdict', () => {
  const parser = 'require "psych"; require "json"; puts JSON.generate(Psych.safe_load(File.read(ARGV[0]), aliases: true))';
  const readWorkflow = (name: string) => JSON.parse(execFileSync('ruby', ['-e', parser, `.github/workflows/${name}`], { encoding: 'utf8' }));
  const verify = readWorkflow('verify.yml');
  const browser = readWorkflow('mkdocs-browser.yml');
  const unit = readWorkflow('mkdocs-unit.yml');
  assert.equal(verify.jobs.verify['timeout-minutes'], 8);
  assert.equal(verify.jobs.verify.steps.find((step: any) => step.id === 'required-observation')['timeout-minutes'], 8);
  assert.equal(browser.jobs.browsers.strategy['max-parallel'], 64);
  for (const command of ['node --test ../tests/engine-boundary.test.ts', 'node --test ../tests/verification-plan.test.ts']) {
    assert.ok(verify.jobs.node.steps.some((step: any) => step.run === command));
    const standalone = unit.jobs['mkdocs-unit'].steps.find((step: any) => step.run === command.replace('../', ''));
    assert.equal(standalone?.if, "github.event_name == 'workflow_dispatch'");
  }
});

test('selects only the latest completed matching workflow', () => {
  const history = { total_count: 1, workflow_runs: [run()] };
  const choose = (input: any) => selectedRun(input, head, 'feature', 'pull_request', '.github/workflows/mkdocs-browser.yml', 1494041149);
  assert.equal(choose(history).id, 42);
  for (const [field, value] of Object.entries({ head_sha: 'c'.repeat(40), head_branch: 'other', event: 'push',
    path: '.github/workflows/other.yml', conclusion: 'cancelled', run_attempt: true, repository: { id: 1 } })) {
    const changed: any = structuredClone(history); changed.workflow_runs[0][field] = value; assert.throws(() => choose(changed), field);
  }
  history.workflow_runs[0].status = 'in_progress'; assert.throws(() => choose(history), Pending);
});

test('an identical commit on another branch cannot replace or block this branch', () => {
  const expected = run(); const other = { ...run(), id: 43, head_branch: 'other' };
  const choose = (input: any) => selectedRun(input, head, 'feature', 'pull_request', '.github/workflows/mkdocs-browser.yml', 1494041149);
  assert.equal(choose({ total_count: 2, workflow_runs: [expected, other] }).id, 42);
  assert.throws(() => choose({ total_count: 1, workflow_runs: [other] }), Pending);
});

test('browser evidence binds the source, execution, controls and recovery attempt', () => {
  browserReceipt(receipt(), run(), head, checkout);
  for (const field of ['renderer_controls', 'persisted_native_reader', 'frontend_faults', 'publication_commands']) {
    const value: any = receipt(); value[field].status = 'failed'; assert.throws(() => browserReceipt(value, run(), head, checkout), field);
  }
  for (const [field, value] of Object.entries({ status: 'failed', executed_cases: 0, source_identity: { head } })) {
    const changed: any = receipt(); changed[field] = value; assert.throws(() => browserReceipt(changed, run(), head, checkout), field);
  }
  const current = { ...run(), run_attempt: 2 }; const recovered: any = receipt();
  assert.throws(() => browserReceipt(recovered, current, head, checkout, new Set(['producer'])));
  recovered.workflow_input_admission = { collector: { run_id: 42, attempt: 2, head, checkout_sha: checkout }, roles: { producer: {} } };
  browserReceipt(recovered, current, head, checkout, new Set(['producer']));
  recovered.workflow_input_admission.collector.attempt = 1;
  assert.throws(() => browserReceipt(recovered, current, head, checkout, new Set(['producer'])));
});

test('the first browser attempt requires every role and the trusted Actions producer', () => {
  const names = new Set(['mkdocs / browser plan', 'mkdocs / navigation', 'webkit-phone']);
  const jobs = [...names].map((name, i) => ({ id: i + 1, name, run_id: 42, head_sha: head, run_attempt: 1, status: 'completed', conclusion: 'success' }));
  const population = { total_count: jobs.length, jobs }; const aggregate = browserJob(population, run(), head, names);
  const check: any = { id: aggregate.id, name: aggregate.name, head_sha: head, status: 'completed', conclusion: 'success', app: { id: 15368 }, check_suite: { id: 77 } };
  producer(check, run(), aggregate, head);
  for (const change of ['missing-webkit', 'duplicate', 'stale-attempt', 'failed']) {
    const data = structuredClone(population);
    if (change === 'missing-webkit') { data.jobs.pop(); data.total_count--; }
    else if (change === 'duplicate') { data.jobs.push(structuredClone(data.jobs[0]!)); data.total_count++; }
    else if (change === 'stale-attempt') data.jobs[0]!.run_attempt = 2;
    else data.jobs[0]!.conclusion = 'failure';
    assert.throws(() => browserJob(data, run(), head, names), change);
  }
  check.app.id = 1; assert.throws(() => producer(check, run(), aggregate, head));
});

test('a recovery can use the authenticated check suite when the attempt list is unavailable', () => {
  const current = { ...run(), run_attempt: 2 };
  const job = { id: 84, name: 'mkdocs / navigation', run_id: 42, run_attempt: 2, head_sha: head, status: 'completed', conclusion: 'success' };
  const data: Record<string, any> = { 'check-suites/77/check-runs?per_page=100': { total_count: 1, check_runs: [{ id: 84, name: job.name }] }, 'actions/jobs/84': job };
  const read = (path: string) => { if (path.includes('/attempts/')) throw new Pending('unavailable'); return data[path]; };
  assert.deepEqual(browserPopulation(read, current), { total_count: 1, jobs: [job] });
  assert.throws(() => browserPopulation(read, { ...current, run_attempt: 1 }), Pending);
});

test('failed Node work and missing or failed integration cannot pass', () => {
  nodeVerdict('success'); for (const state of ['failure', 'cancelled', 'skipped', '']) assert.throws(() => nodeVerdict(state));
  const job = { id: 84, name: 'integration', run_id: 42, run_attempt: 1, head_sha: head, status: 'completed', conclusion: 'success',
    steps: [{ name: 'Reconcile current engine execution', status: 'completed', conclusion: 'success' }] };
  assert.equal(integrationJob({ total_count: 1, jobs: [job] }, run(), head).id, 84);
  for (const conclusion of ['failure', 'cancelled', 'skipped']) assert.throws(() => integrationJob({ total_count: 1, jobs: [{ ...job, conclusion }] }, run(), head));
  assert.throws(() => integrationJob({ total_count: 0, jobs: [] }, run(), head));
});

test('generated browser evidence requires exact source and one successful physical owner per case', () => {
  const manifest = { schema: 1, modules: { 'test_case.py': { owner: 'ui', status: 'active', ids: ['A.test_one', 'B.test_two'] } } };
  const files = { 'v1/test_case.py': 'a'.repeat(64) };
  const value = { source_identity: { files: { ...files } },
    renderer_controls: { groups: { renderer: { python_cases: [{ id: 'A.test_one', status: 'passed', errors: [] }],
      node_executed: 1, node_cases: [{ id: ['reader.test.js', 1], status: 'passed' }] } } },
    publication_commands: { cases: [{ id: 'B.test_two', status: 'passed', errors: [] }] } };
  generatedEvidence(value, manifest, files);
  for (const change of ['missing', 'duplicate', 'failed', 'changed', 'extra-file', 'missing-node', 'failed-node']) {
    const altered = structuredClone(value);
    if (change === 'missing') altered.publication_commands.cases.pop();
    else if (change === 'duplicate') altered.renderer_controls.groups.renderer.python_cases.push({ id: 'B.test_two', status: 'passed', errors: [] });
    else if (change === 'failed') altered.publication_commands.cases[0].status = 'failed';
    else if (change === 'changed') altered.source_identity.files['v1/test_case.py'] = 'b'.repeat(64);
    else if (change === 'extra-file') (altered.source_identity.files as Record<string, string>)['v1/foreign.py'] = 'c'.repeat(64);
    else if (change === 'missing-node') altered.renderer_controls.groups.renderer.node_cases.pop();
    else altered.renderer_controls.groups.renderer.node_cases[0].status = 'failed';
    assert.throws(() => generatedEvidence(altered, manifest, files), change);
  }
});

const steps = ['Enforce MkDocs module boundaries', 'Run npm audit --prefix v1/tests/bijux-docs', 'Run npm audit --prefix v1/shared/bijux-docs/tooling/diagrams',
  'Run npm ci --prefix v1/tests/bijux-docs',
  'Run python -m venv --without-pip "$GITHUB_WORKSPACE/artifacts/v1/mkdocs-python"', 'Check generated browser ownership',
  'Install pinned diagram build dependencies', 'Run python -B v1/tests/source/generated_suite.py --source --workers 4', 'Retain source test inventory',
  'Run bash v1/tests/source/development_clean_checkout.sh', 'Retain clean-checkout evidence',
  'Run bash v1/tests/source/native_publication_installer.sh', 'Reconcile current engine execution'];

test('the complete verdict refuses failed unit work, omitted browser work, integration failure and an incorrect producer', () => {
  const context = { head, checkout, branch: 'feature', event: 'pull_request', repository: 'bijux/bijux-ui', headRepository: 1494041149, runId: 1, attempt: 1 };
  const plan = { head, node: true, mkdocs: true }; const common = { head_sha: head, head_branch: 'feature', event: 'pull_request',
    repository: { id: 1494041149 }, head_repository: { id: 1494041149 }, status: 'completed', conclusion: 'success', run_attempt: 1 };
  const current = { ...common, id: 1, path: '.github/workflows/verify.yml', check_suite_id: 71 };
  const unit = { ...common, id: 2, path: '.github/workflows/mkdocs-unit.yml', check_suite_id: 72 };
  const browser = { ...common, id: 3, path: '.github/workflows/mkdocs-browser.yml', check_suite_id: 73 };
  const job = (id: number, name: string, runId: number, jobSteps: any[] = [], conclusion = 'success') => ({ id, name, run_id: runId, run_attempt: 1, head_sha: head, status: 'completed', conclusion, steps: jobSteps });
  const checked = (item: any, suite: number) => ({ id: item.id, name: item.name, head_sha: head, status: 'completed', conclusion: 'success', app: { id: 15368 }, check_suite: { id: suite } });
  const integration = job(11, 'integration', 1, [{ name: 'Reconcile current engine execution', status: 'completed', conclusion: 'success' }]);
  const node = job(14, 'node', 1, [{ name: 'Reconcile current engine execution', status: 'completed', conclusion: 'success' }]);
  const unitJob = job(21, 'mkdocs-unit', 2, steps.map(name => ({ name, status: 'completed', conclusion: 'success' })));
  const dispatch = job(22, 'consumer-publication-proof', 2, [], 'skipped');
  const catalogue = ['source', 'renderer', 'typed-entrypoint', 'tracked-entrypoint'].map((group, index) =>
    job(40 + index, `catalogue / ${group}`, 2, ['Qualify catalogue group', 'Retain catalogue group evidence'].map(name => ({ name, status: 'completed', conclusion: 'success' }))));
  const packageJob = job(70, 'mkdocs-package', 2, ['Build and verify installed MkDocs package', 'Retain installed consumer receipts'].map(name => ({ name, status: 'completed', conclusion: 'success' })));
  const qualityJob = job(80, 'mkdocs-quality', 2, ['Install pinned MkDocs quality tools', 'Run MkDocs quality checks'].map(name => ({ name, status: 'completed', conclusion: 'success' })));
  const imageJob = job(90, 'mkdocs-image', 2, [{ name: 'Build and verify MkDocs runtime image', status: 'completed', conclusion: 'success' }]);
  const planJob = job(31, 'mkdocs / browser plan', 3); const fixture = job(32, 'mkdocs / navigation fixtures', 3); const aggregate = job(33, 'mkdocs / navigation', 3);
  const unitKey = `actions/workflows/mkdocs-unit.yml/runs?head_sha=${head}&event=pull_request&per_page=100`;
  const browserKey = `actions/workflows/mkdocs-browser.yml/runs?head_sha=${head}&event=pull_request&per_page=100`;
  const data: Record<string, any> = { 'actions/runs/1': current, 'actions/runs/1/attempts/1/jobs?per_page=100': { total_count: 2, jobs: [integration, node] },
    [unitKey]: { total_count: 1, workflow_runs: [unit] }, 'actions/runs/2/attempts/1/jobs?per_page=100': { total_count: 9, jobs: [unitJob, dispatch, ...catalogue, packageJob, qualityJob, imageJob] },
    [browserKey]: { total_count: 1, workflow_runs: [browser] }, 'actions/runs/3/attempts/1/jobs?per_page=100': { total_count: 3, jobs: [planJob, fixture, aggregate] },
    'check-runs/11': checked(integration, 71), 'check-runs/14': checked(node, 71), 'check-runs/21': checked(unitJob, 72), 'check-runs/33': checked(aggregate, 73) };
  const value = receipt(); value.producer_envelope.workflow_run_id = '3';
  const execute = (input: Record<string, any>) => evaluate(path => input[path], () => Buffer.alloc(0), context, plan, 'success',
    () => ({ producer: { job_name: 'mkdocs / navigation fixtures' } }), () => value,
    observed => assert.equal(observed, value));
  assert.equal(execute(data).browser_run, 3);
  for (const [key, name] of [[unitKey, 'mkdocs-unit.yml'], [browserKey, 'mkdocs-browser.yml']]) {
    const pending = structuredClone(data);
    pending[key].workflow_runs[0].status = 'in_progress';
    assert.throws(() => execute(pending), (error: any) => error instanceof Pending && error.message.includes(name));
  }
  const retried = structuredClone(data);
  retried[unitKey].workflow_runs[0].run_attempt = 2;
  const retriedUnit = { ...retried['actions/runs/2/attempts/1/jobs?per_page=100'].jobs[0], id: 24, run_attempt: 2 };
  retried['actions/runs/2/attempts/2/jobs?per_page=100'] = { total_count: 8, jobs: [retriedUnit, ...catalogue.map((item: any) => ({ ...item, id: item.id + 10, run_attempt: 2 })), { ...packageJob, id: 71, run_attempt: 2 }, { ...qualityJob, id: 81, run_attempt: 2 }, { ...imageJob, id: 91, run_attempt: 2 }] };
  retried['check-runs/24'] = checked(retriedUnit, 72);
  assert.equal(execute(retried).unit_attempt, 2);
  for (const change of ['unit', 'catalogue-missing', 'catalogue-failed', 'package-failed', 'package-missing', 'package-step-skipped', 'quality-missing', 'quality-step-skipped', 'image-missing', 'image-step-skipped', 'diagram-missing', 'diagram-failed', 'browser', 'integration', 'node', 'node-producer', 'producer']) {
    const changed = structuredClone(data);
    if (change === 'unit') changed['actions/runs/2/attempts/1/jobs?per_page=100'].jobs[0].conclusion = 'failure';
    else if (change === 'catalogue-missing') { changed['actions/runs/2/attempts/1/jobs?per_page=100'].jobs.splice(2, 1); changed['actions/runs/2/attempts/1/jobs?per_page=100'].total_count--; }
    else if (change === 'catalogue-failed') changed['actions/runs/2/attempts/1/jobs?per_page=100'].jobs[2].conclusion = 'failure';
    else if (change === 'package-failed') changed['actions/runs/2/attempts/1/jobs?per_page=100'].jobs[6].conclusion = 'failure';
    else if (change === 'package-missing') { changed['actions/runs/2/attempts/1/jobs?per_page=100'].jobs.splice(6, 1); changed['actions/runs/2/attempts/1/jobs?per_page=100'].total_count--; }
    else if (change === 'package-step-skipped') changed['actions/runs/2/attempts/1/jobs?per_page=100'].jobs[6].steps[0].conclusion = 'skipped';
    else if (change === 'quality-missing') { changed['actions/runs/2/attempts/1/jobs?per_page=100'].jobs.splice(7, 1); changed['actions/runs/2/attempts/1/jobs?per_page=100'].total_count--; }
    else if (change === 'quality-step-skipped') changed['actions/runs/2/attempts/1/jobs?per_page=100'].jobs[7].steps[0].conclusion = 'skipped';
    else if (change === 'image-missing') { changed['actions/runs/2/attempts/1/jobs?per_page=100'].jobs.pop(); changed['actions/runs/2/attempts/1/jobs?per_page=100'].total_count--; }
    else if (change === 'image-step-skipped') changed['actions/runs/2/attempts/1/jobs?per_page=100'].jobs[8].steps[0].conclusion = 'skipped';
    else if (change === 'diagram-missing') changed['actions/runs/2/attempts/1/jobs?per_page=100'].jobs[0].steps = changed['actions/runs/2/attempts/1/jobs?per_page=100'].jobs[0].steps.filter((step: any) => step.name !== 'Install pinned diagram build dependencies');
    else if (change === 'diagram-failed') changed['actions/runs/2/attempts/1/jobs?per_page=100'].jobs[0].steps.find((step: any) => step.name === 'Install pinned diagram build dependencies').conclusion = 'failure';
    else if (change === 'browser') { changed['actions/runs/3/attempts/1/jobs?per_page=100'].jobs.pop(); changed['actions/runs/3/attempts/1/jobs?per_page=100'].total_count--; }
    else if (change === 'node') changed['actions/runs/1/attempts/1/jobs?per_page=100'].jobs[1].conclusion = 'failure';
    else if (change === 'node-producer') changed['check-runs/14'].app.id = 1;
    else if (change === 'integration') changed['actions/runs/1/attempts/1/jobs?per_page=100'].jobs[0].conclusion = 'failure';
    else changed['check-runs/33'].app.id = 1;
    assert.throws(() => execute(changed), change);
  }
});
