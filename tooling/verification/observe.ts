/** Observe current GitHub Actions evidence without granting publication authority. */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Pending, browserJob, browserReceipt, executionJob, integrationJob, nodeVerdict, producer, requireEvidence, selectedRun } from './required.ts';
import { verifyGeneratedEvidence } from './generated.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const repository = 'bijux/bijux-ui';
const revision = /^[a-f0-9]{40}$/;
const browserPath = '.github/workflows/mkdocs-browser.yml';
const unitPath = '.github/workflows/mkdocs-unit.yml';
const verifyPath = '.github/workflows/verify.yml';

type Read = (path: string) => any;
type Bytes = (path: string) => Buffer;

export function api(path: string, binary = false): any {
  let output: Buffer;
  try {
    output = execFileSync('gh', ['api', '--hostname', 'github.com', `repos/${repository}/${path}`],
      { cwd: root, timeout: 60000, maxBuffer: 16 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (error: any) {
    const diagnostic = String(error?.stderr ?? error?.message ?? '');
    if (/HTTP (?:429|5\d\d)|timed? ?out|ETIMEDOUT/i.test(diagnostic)) throw new Pending('GitHub Actions metadata is temporarily unavailable');
    throw new Error('GitHub Actions metadata could not be read with the current permissions');
  }
  if (binary) return output;
  const value = JSON.parse(output.toString('utf8'));
  requireEvidence(value && typeof value === 'object' && !Array.isArray(value), 'GitHub Actions metadata is malformed');
  return value;
}

function python(script: string, input?: any): any {
  const output = execFileSync('python3', ['-B', '-c', script], {
    cwd: root, env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' },
    input: input === undefined ? '' : JSON.stringify(input), encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  return JSON.parse(output);
}

export function roleRegistry(): Record<string, any> {
  return python(`import importlib.util,json\np='v1/tests/bijux-docs/execution/workflow_collection.py'\ns=importlib.util.spec_from_file_location('required_roles',p)\nm=importlib.util.module_from_spec(s)\ns.loader.exec_module(m)\nprint(json.dumps(m.registry()))`);
}

export function unitJob(population: any, run: any, head: string, original?: any): any {
  return python(`import json,sys\nfrom v1.tooling.distribution.admission import gate_job\nv=json.load(sys.stdin)\nprint(json.dumps(gate_job(v['jobs'],v['run'],v['head'],v.get('original'))))`, { jobs: population, run, head, original });
}

export function unitProducer(check: any, run: any, job: any, head: string): void {
  python(`import json,sys\nfrom v1.tooling.distribution.admission import gate_producer\nv=json.load(sys.stdin)\ngate_producer(v['check'],v['run'],v['job'],v['head'])\nprint('{}')`, { check, run, job, head });
}

function matching(read: Read, file: string, head: string, branch: string, event: string, headRepository: number): any {
  try {
    return selectedRun(read(`actions/workflows/${file}/runs?head_sha=${head}&event=${event}&per_page=100`),
      head, branch, event, `.github/workflows/${file}`, headRepository);
  } catch (error) {
    if (error instanceof Pending) throw new Pending(`${file}: ${error.message}`);
    throw error;
  }
}

function jobs(read: Read, run: any): any {
  return read(`actions/runs/${run.id}/attempts/${run.run_attempt}/jobs?per_page=100`);
}

function check(read: Read, run: any, job: any, head: string): void {
  producer(read(`check-runs/${job.id}`), run, job, head);
}

export function browserPopulation(read: Read, run: any): any {
  try { return jobs(read, run); } catch (error) {
    if (!(error instanceof Pending) || run.run_attempt === 1) throw error;
    const suite = read(`check-suites/${run.check_suite_id}/check-runs?per_page=100`);
    requireEvidence(Number.isSafeInteger(suite.total_count) && Array.isArray(suite.check_runs)
      && suite.total_count === suite.check_runs.length && suite.total_count <= 100, 'browser check suite is incomplete');
    const matches = suite.check_runs.filter((item: any) => item?.name === 'mkdocs / navigation');
    requireEvidence(matches.length === 1 && Number.isSafeInteger(matches[0].id), 'browser recovery check is missing or duplicated');
    return { total_count: 1, jobs: [read(`actions/jobs/${matches[0].id}`)] };
  }
}

export function browserArtifact(read: Read, bytes: Bytes, run: any, checkout: string): any {
  const artifacts: any[] = []; let total: number | undefined;
  for (let page = 1; page <= 4; page++) {
    const result = read(`actions/runs/${run.id}/artifacts?per_page=100&page=${page}`);
    requireEvidence(Number.isSafeInteger(result.total_count) && result.total_count >= 0 && result.total_count <= 400
      && Array.isArray(result.artifacts), 'browser artifact inventory is invalid');
    total ??= result.total_count;
    requireEvidence(total === result.total_count, 'browser artifact inventory changed during observation');
    artifacts.push(...result.artifacts);
    if (artifacts.length >= total!) break;
  }
  requireEvidence(total !== undefined && artifacts.length === total, 'browser artifact inventory is incomplete');
  const name = `docs-navigation-complete-${checkout}-${run.run_attempt}`;
  const matches = artifacts.filter(item => item?.name === name);
  requireEvidence(matches.length === 1 && Number.isSafeInteger(matches[0].id) && matches[0].id > 0
    && matches[0].expired === false && Number.isSafeInteger(matches[0].size_in_bytes)
    && matches[0].size_in_bytes > 0 && matches[0].size_in_bytes <= 16 * 1024 * 1024,
  'browser qualification artifact is missing, expired or duplicated');
  const archive = bytes(`actions/artifacts/${matches[0].id}/zip`);
  requireEvidence(archive.length <= 16 * 1024 * 1024, 'browser evidence archive is too large');
  const parent = resolve(root, 'artifacts/verification'); mkdirSync(parent, { recursive: true });
  const directory = mkdtempSync(resolve(parent, 'browser-evidence-'));
  const path = resolve(directory, 'qualification.zip'); writeFileSync(path, archive, { flag: 'wx' });
  const entries = execFileSync('unzip', ['-Z', '-1', path], { encoding: 'utf8', maxBuffer: 1024 * 1024 }).trim().split('\n');
  requireEvidence(entries.length === 1 && entries[0] === 'navigation-qualification.json', 'browser qualification archive has unexpected contents');
  const content = execFileSync('unzip', ['-p', path, 'navigation-qualification.json'], { maxBuffer: 64 * 1024 * 1024 });
  const value = JSON.parse(content.toString('utf8'));
  requireEvidence(value && typeof value === 'object' && !Array.isArray(value), 'browser qualification is malformed');
  return value;
}

export function verdictArtifact(read: Read, bytes: Bytes, run: any): any {
  const artifacts: any[] = []; let total: number | undefined;
  for (let page = 1; page <= 4; page++) {
    const result = read(`actions/runs/${run.id}/artifacts?per_page=100&page=${page}`);
    requireEvidence(Number.isSafeInteger(result.total_count) && result.total_count >= 0 && result.total_count <= 400
      && Array.isArray(result.artifacts), 'verdict artifact inventory is invalid');
    total ??= result.total_count;
    requireEvidence(total === result.total_count, 'verdict artifact inventory changed during observation');
    artifacts.push(...result.artifacts);
    if (artifacts.length >= total!) break;
  }
  requireEvidence(total !== undefined && artifacts.length === total, 'verdict artifact inventory is incomplete');
  const name = `ui-required-verification-observation-${run.run_attempt}`;
  const matches = artifacts.filter(item => item?.name === name);
  requireEvidence(matches.length === 1 && Number.isSafeInteger(matches[0].id) && matches[0].id > 0
    && matches[0].expired === false && Number.isSafeInteger(matches[0].size_in_bytes)
    && matches[0].size_in_bytes > 0 && matches[0].size_in_bytes <= 1024 * 1024,
  'verdict observation is missing, expired or duplicated');
  const archive = bytes(`actions/artifacts/${matches[0].id}/zip`);
  requireEvidence(archive.length <= 1024 * 1024, 'verdict observation archive is too large');
  const parent = resolve(root, 'artifacts/verification'); mkdirSync(parent, { recursive: true });
  const directory = mkdtempSync(resolve(parent, 'verdict-evidence-'));
  const path = resolve(directory, 'observation.zip'); writeFileSync(path, archive, { flag: 'wx' });
  const entries = execFileSync('unzip', ['-Z', '-1', path], { encoding: 'utf8', maxBuffer: 1024 * 1024 }).trim().split('\n');
  requireEvidence(entries.length === 1 && entries[0] === 'required-evidence.json', 'verdict observation archive has unexpected contents');
  const content = execFileSync('unzip', ['-p', path, 'required-evidence.json'], { maxBuffer: 1024 * 1024 });
  const value = JSON.parse(content.toString('utf8'));
  requireEvidence(value && typeof value === 'object' && !Array.isArray(value), 'verdict observation is malformed');
  return value;
}

export function evaluate(read: Read, bytes: Bytes, context: any, plan: any, nodeOutcome: string,
  registry = roleRegistry, artifact = browserArtifact, generated = verifyGeneratedEvidence): any {
  const { head, checkout, branch, event, headRepository } = context;
  requireEvidence(context.repository === repository && ['pull_request', 'push'].includes(event)
    && revision.test(head) && revision.test(checkout) && typeof branch === 'string' && branch.length > 0
    && Number.isSafeInteger(headRepository) && headRepository > 0, 'required verification context is invalid');
  requireEvidence(plan.head === head && typeof plan.node === 'boolean' && typeof plan.mkdocs === 'boolean',
    'independently recomputed workload plan is invalid');
  nodeVerdict(nodeOutcome);
  const current = read(`actions/runs/${context.runId}`);
  requireEvidence(Number.isSafeInteger(context.attempt) && context.attempt > 0
    && current.id === context.runId && current.run_attempt === context.attempt && current.head_sha === head
    && current.head_branch === branch && current.event === event && current.path === verifyPath
    && current.repository?.id === 1494041149 && current.head_repository?.id === headRepository,
  'required verification run identity differs');
  const evidence: any = { schema: 1, head, checkout, node: plan.node, mkdocs: plan.mkdocs };
  const currentJobs = jobs(read, current);
  const names = new Set(currentJobs.jobs.map((job: any) => job.name));
  requireEvidence(current.run_attempt <= 20, 'verification attempt history is too large');
  const needsHistory = !names.has('node') || (event === 'pull_request' && !names.has('integration'));
  const history = needsHistory && current.run_attempt > 1
    ? Array.from({ length: current.run_attempt - 1 }, (_, index) =>
      read(`actions/runs/${current.id}/attempts/${index + 1}/jobs?per_page=100`)) : [];
  const node = executionJob(currentJobs, current, head, 'node', history);
  check(read, current, node, head); evidence.node_job = node.id;
  if (event === 'pull_request') {
    const integration = integrationJob(currentJobs, current, head, history);
    check(read, current, integration, head); evidence.integration_job = integration.id;
  }
  if (plan.mkdocs) {
    const unit = matching(read, 'mkdocs-unit.yml', head, branch, event, headRepository);
    requireEvidence(unit.path === unitPath, 'unit workflow differs');
    const population = jobs(read, unit);
    requireEvidence(unit.run_attempt <= 20, 'unit workflow attempt history is too large');
    const original = unit.run_attempt > 1 && population.total_count < 9
      ? Array.from({ length: unit.run_attempt - 1 }, (_, index) =>
        read(`actions/runs/${unit.id}/attempts/${index + 1}/jobs?per_page=100`)) : undefined;
    const unitResult = unitJob(population, unit, head, original);
    unitProducer(read(`check-runs/${unitResult.id}`), unit, unitResult, head);
    const browser = matching(read, 'mkdocs-browser.yml', head, branch, event, headRepository);
    requireEvidence(browser.path === browserPath, 'browser workflow differs');
    const roles = registry();
    const names = new Set<string>([...Object.values(roles).map((entry: any) => entry.job_name), 'mkdocs / browser plan', 'mkdocs / navigation']);
    requireEvidence(names.size === Object.keys(roles).length + 2, 'browser role declarations overlap');
    const aggregate = browserJob(browserPopulation(read, browser), browser, head, names);
    check(read, browser, aggregate, head);
    const receipt = artifact(read, bytes, browser, checkout);
    browserReceipt(receipt, browser, head, checkout, new Set(Object.keys(roles)));
    generated(receipt, root);
    for (const [observed, file] of [[unit, 'mkdocs-unit.yml'], [browser, 'mkdocs-browser.yml']] as const) {
      const latest = matching(read, file, head, branch, event, headRepository);
      requireEvidence(latest.id === observed.id && latest.run_attempt === observed.run_attempt, 'workflow attempt changed during observation');
    }
    Object.assign(evidence, { unit_run: unit.id, unit_attempt: unit.run_attempt, browser_run: browser.id, browser_attempt: browser.run_attempt });
  }
  return evidence;
}

async function main(): Promise<void> {
  const env = process.env;
  const context = { head: env.BIJUX_UI_HEAD_SHA ?? '', checkout: env.BIJUX_UI_EVENT_SHA ?? '',
    branch: env.BIJUX_UI_HEAD_BRANCH ?? '', event: env.GITHUB_EVENT_NAME ?? '', repository: env.GITHUB_REPOSITORY ?? '',
    headRepository: Number(env.BIJUX_UI_HEAD_REPOSITORY_ID ?? 0), runId: Number(env.GITHUB_RUN_ID ?? 0),
    attempt: Number(env.GITHUB_RUN_ATTEMPT ?? 0) };
  const plan = JSON.parse(readFileSync(resolve(root, 'artifacts/verification/required.json'), 'utf8'));
  const deadline = Date.now() + 7 * 60 * 1000;
  for (;;) {
    try {
      const result = evaluate(path => api(path), path => api(path, true), context, plan, env.BIJUX_NODE_RESULT ?? '');
      const output = resolve(root, 'artifacts/verification/required-evidence.json');
      mkdirSync(dirname(output), { recursive: true }); writeFileSync(output, JSON.stringify(result, null, 2) + '\n');
      process.stdout.write(JSON.stringify(result) + '\n'); return;
    } catch (error) {
      if (!(error instanceof Pending)) throw error;
      if (Date.now() >= deadline) throw new Error('required evidence did not become available before the deadline');
      process.stdout.write(error.message + '\n'); await delay(15000);
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main();
