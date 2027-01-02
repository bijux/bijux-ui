/** Admit a candidate only after the current main source has a complete UI verdict. */
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { api, browserArtifact, browserPopulation, roleRegistry, verdictArtifact } from './observe.ts';
import { browserJob, browserReceipt, executionJob, producer, requireEvidence, selectedRun } from './required.ts';
import { verifyGeneratedEvidence } from './generated.ts';

const repositoryId = 1494041149;
const ownerId = 222414480;
type Read = (path: string) => any;
type Bytes = (path: string) => Buffer;

function currentMain(read: Read, source: string): void {
  const reference = read('git/ref/heads/main').object;
  requireEvidence(reference?.type === 'commit' && reference.sha === source, 'candidate source is not current main');
}

function pushVerdict(read: Read, source: string): any {
  const runs = read(`actions/workflows/verify.yml/runs?head_sha=${source}&event=push&per_page=100`);
  const run = selectedRun(runs, source, 'main', 'push', '.github/workflows/verify.yml', repositoryId);
  requireEvidence(run.run_attempt <= 20, 'verification attempt history is too large');
  const population = read(`actions/runs/${run.id}/attempts/${run.run_attempt}/jobs?per_page=100`);
  requireEvidence(Number.isSafeInteger(population.total_count) && Array.isArray(population.jobs)
    && population.jobs.length === population.total_count && population.jobs.length > 0 && population.jobs.length <= 3,
  'required verdict job population is incomplete');
  const currentNames = new Set(population.jobs.map((job: any) => job.name));
  const history = run.run_attempt > 1 && currentNames.size < 3
    ? Array.from({ length: run.run_attempt - 1 }, (_, index) => read(`actions/runs/${run.id}/attempts/${index + 1}/jobs?per_page=100`)) : [];
  const selected = new Map<string, any>(); const identities = new Set<number>();
  for (const [index, item] of [...history, population].entries()) {
    const attempt = history.length ? index + 1 : run.run_attempt;
    requireEvidence(Number.isSafeInteger(item?.total_count) && Array.isArray(item.jobs)
      && item.total_count === item.jobs.length && item.jobs.length > 0 && item.jobs.length <= 3
      && new Set(item.jobs.map((job: any) => job.name)).size === item.jobs.length,
    'required verdict attempt is incomplete');
    for (const job of item.jobs) {
      requireEvidence(['verify', 'node', 'integration'].includes(job.name) && Number.isSafeInteger(job.id)
        && job.id > 0 && !identities.has(job.id) && job.run_id === run.id && job.run_attempt === attempt
        && job.head_sha === source && job.status === 'completed', 'required verdict job identity differs');
      identities.add(job.id); selected.set(job.name, job);
    }
  }
  const verdict = selected.get('verify'); const excluded = selected.get('integration');
  requireEvidence(verdict?.run_attempt === run.run_attempt && verdict.conclusion === 'success'
    && excluded?.conclusion === 'skipped' && Array.isArray(excluded.steps) && excluded.steps.length === 0
    && Array.isArray(verdict.steps), 'required verdict or push exclusion differs');
  const node = executionJob(population, run, source, 'node', history);
  for (const name of ['Observe required UI verification', 'Retain required UI verification observation', 'Enforce required UI verification']) {
    const steps = verdict.steps.filter((step: any) => step.name === name);
    requireEvidence(steps.length === 1 && steps[0].status === 'completed' && steps[0].conclusion === 'success',
      'required verification step did not execute: ' + name);
  }
  producer(read(`check-runs/${node.id}`), run, node, source);
  producer(read(`check-runs/${verdict.id}`), run, verdict, source);
  return run;
}

function latestBrowser(read: Read, source: string): any {
  const runs: any[] = [];
  for (const event of ['push', 'workflow_dispatch']) {
    const history = read(`actions/workflows/mkdocs-browser.yml/runs?head_sha=${source}&event=${event}&per_page=100`);
    requireEvidence(Number.isSafeInteger(history.total_count) && history.total_count >= 0 && history.total_count <= 100
      && Array.isArray(history.workflow_runs) && history.workflow_runs.length === history.total_count,
    'browser qualification history is incomplete');
    for (const run of history.workflow_runs) {
      requireEvidence(Number.isSafeInteger(run.id) && run.id > 0 && run.head_sha === source
        && typeof run.head_branch === 'string' && run.event === event && run.path === '.github/workflows/mkdocs-browser.yml'
        && run.repository?.id === repositoryId && run.head_repository?.id === repositoryId
        && Number.isSafeInteger(run.run_attempt) && run.run_attempt > 0, 'browser qualification identity differs');
      if (run.head_branch === 'main') runs.push(run);
    }
  }
  requireEvidence(runs.length > 0 && new Set(runs.map(run => run.id)).size === runs.length, 'no current-source browser qualification exists');
  const latest = runs.reduce((a, b) => a.id > b.id ? a : b);
  if (latest.event === 'workflow_dispatch') requireEvidence(latest.actor?.id === ownerId && latest.triggering_actor?.id === ownerId,
    'full browser qualification was not requested by the owner');
  requireEvidence(latest.status === 'completed' && latest.conclusion === 'success', 'latest browser qualification did not pass');
  return latest;
}

export function qualifyCandidate(read: Read, bytes: Bytes, source: string, registry = roleRegistry, artifact = browserArtifact,
  generated = verifyGeneratedEvidence, observation = verdictArtifact): any {
  requireEvidence(/^[a-f0-9]{40}$/.test(source), 'candidate source is invalid');
  currentMain(read, source);
  const verdict = pushVerdict(read, source);
  const browser = latestBrowser(read, source);
  const observed = observation(read, bytes, verdict);
  requireEvidence(observed?.schema === 1 && observed.head === source && observed.checkout === source
    && typeof observed.mkdocs === 'boolean', 'verdict observation belongs to another source');
  if (observed.mkdocs) {
    const pushBrowser = selectedRun(read(`actions/workflows/mkdocs-browser.yml/runs?head_sha=${source}&event=push&per_page=100`),
      source, 'main', 'push', '.github/workflows/mkdocs-browser.yml', repositoryId);
    const pushUnit = selectedRun(read(`actions/workflows/mkdocs-unit.yml/runs?head_sha=${source}&event=push&per_page=100`),
      source, 'main', 'push', '.github/workflows/mkdocs-unit.yml', repositoryId);
    requireEvidence(observed.browser_run === pushBrowser.id && observed.browser_attempt === pushBrowser.run_attempt
      && observed.unit_run === pushUnit.id && observed.unit_attempt === pushUnit.run_attempt,
    'verdict does not reflect the latest producer attempts');
  } else {
    requireEvidence(browser.event === 'workflow_dispatch', 'a full browser qualification is required for this verdict');
  }
  const roles = registry();
  const names = new Set<string>([...Object.values(roles).map((entry: any) => entry.job_name), 'mkdocs / browser plan', 'mkdocs / navigation']);
  requireEvidence(names.size === Object.keys(roles).length + 2, 'browser role declarations overlap');
  const job = browserJob(browserPopulation(read, browser), browser, source, names);
  producer(read(`check-runs/${job.id}`), browser, job, source);
  const receipt = artifact(read, bytes, browser, source);
  browserReceipt(receipt, browser, source, source, new Set(Object.keys(roles)));
  generated(receipt, process.cwd());
  const newVerdict = pushVerdict(read, source); const newBrowser = latestBrowser(read, source);
  requireEvidence(newVerdict.id === verdict.id && newVerdict.run_attempt === verdict.run_attempt
    && newBrowser.id === browser.id && newBrowser.run_attempt === browser.run_attempt,
  'qualification changed during candidate admission');
  if (observed.mkdocs) {
    const pushBrowser = selectedRun(read(`actions/workflows/mkdocs-browser.yml/runs?head_sha=${source}&event=push&per_page=100`),
      source, 'main', 'push', '.github/workflows/mkdocs-browser.yml', repositoryId);
    const pushUnit = selectedRun(read(`actions/workflows/mkdocs-unit.yml/runs?head_sha=${source}&event=push&per_page=100`),
      source, 'main', 'push', '.github/workflows/mkdocs-unit.yml', repositoryId);
    requireEvidence(observed.browser_run === pushBrowser.id && observed.browser_attempt === pushBrowser.run_attempt
      && observed.unit_run === pushUnit.id && observed.unit_attempt === pushUnit.run_attempt,
      'verdict producer changed during candidate admission');
  }
  currentMain(read, source);
  return { schema: 1, source, verdict_run: verdict.id, verdict_attempt: verdict.run_attempt,
    browser_run: browser.id, browser_attempt: browser.run_attempt,
    ...(observed.mkdocs ? { unit_run: observed.unit_run, unit_attempt: observed.unit_attempt } : {}) };
}

function main(): void {
  const result = qualifyCandidate(path => api(path), path => api(path, true), process.argv[2] ?? '');
  process.stdout.write(JSON.stringify(result) + '\n');
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
