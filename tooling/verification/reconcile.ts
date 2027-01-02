/** Re-run only the required verdict after a selected producer changes attempt. */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { api, verdictArtifact } from './observe.ts';
import { requireEvidence } from './required.ts';

const repositoryId = 1494041149;
const paths = new Map([
  ['.github/workflows/mkdocs-unit.yml', 'unit'],
  ['.github/workflows/mkdocs-browser.yml', 'browser'],
]);
type Read = (path: string) => any;

export function reconcile(read: Read, event: any, observation: (run: any) => any, rerun: (job: number) => void): string {
  const trigger = event?.workflow_run;
  const role = paths.get(trigger?.path);
  requireEvidence(['in_progress', 'completed'].includes(event?.action) && role
    && event.repository?.id === repositoryId && trigger.repository?.id === repositoryId
    && ['push', 'pull_request'].includes(trigger.event) && /^[a-f0-9]{40}$/.test(trigger.head_sha)
    && typeof trigger.head_branch === 'string' && trigger.head_branch.length > 0
    && Number.isSafeInteger(trigger.id) && trigger.id > 0
    && Number.isSafeInteger(trigger.run_attempt) && trigger.run_attempt > 0
    && Number.isSafeInteger(trigger.head_repository?.id) && trigger.head_repository.id > 0,
  'producer event is invalid');
  const actual = read(`actions/runs/${trigger.id}`);
  requireEvidence(actual.id === trigger.id && actual.path === trigger.path && actual.event === trigger.event
    && actual.head_sha === trigger.head_sha && actual.head_branch === trigger.head_branch
    && actual.repository?.id === repositoryId && actual.head_repository?.id === trigger.head_repository.id,
  'producer identity differs from the event');
  if (actual.run_attempt !== trigger.run_attempt) return 'superseded producer attempt';
  const file = trigger.path.split('/').at(-1);
  const producers = read(`actions/workflows/${file}/runs?head_sha=${trigger.head_sha}&event=${trigger.event}&per_page=100`);
  requireEvidence(Number.isSafeInteger(producers.total_count) && producers.total_count >= 0 && producers.total_count <= 100
    && Array.isArray(producers.workflow_runs) && producers.workflow_runs.length === producers.total_count,
  'producer history is incomplete');
  const selected = producers.workflow_runs.filter((run: any) => run.head_branch === trigger.head_branch
    && run.head_repository?.id === trigger.head_repository.id);
  requireEvidence(selected.length > 0 && selected.every((run: any) => Number.isSafeInteger(run.id) && run.id > 0
    && run.head_sha === trigger.head_sha && run.event === trigger.event && run.path === trigger.path
    && run.repository?.id === repositoryId), 'producer history contains another identity');
  if (selected.some((run: any) => run.id > trigger.id)) return 'superseded producer run';
  const history = read(`actions/workflows/verify.yml/runs?head_sha=${trigger.head_sha}&event=${trigger.event}&per_page=100`);
  requireEvidence(Number.isSafeInteger(history.total_count) && history.total_count >= 0 && history.total_count <= 100
    && Array.isArray(history.workflow_runs) && history.workflow_runs.length === history.total_count,
  'verdict history is incomplete');
  const matches = history.workflow_runs.filter((run: any) => run.head_branch === trigger.head_branch
    && run.head_repository?.id === trigger.head_repository.id);
  if (!matches.length) return 'verdict not started';
  requireEvidence(matches.every((run: any) => Number.isSafeInteger(run.id) && run.id > 0
    && run.head_sha === trigger.head_sha && run.event === trigger.event
    && run.path === '.github/workflows/verify.yml' && run.repository?.id === repositoryId
    && Number.isSafeInteger(run.run_attempt) && run.run_attempt > 0 && run.run_attempt <= 20),
  'verdict history contains another producer');
  const verdict = matches.reduce((left: any, right: any) => left.id > right.id ? left : right);
  if (verdict.status !== 'completed') return 'verdict already running';
  if (verdict.conclusion === 'success') {
    let receipt: any;
    try { receipt = observation(verdict); } catch { /* Missing evidence requires a fresh verdict. */ }
    if (receipt?.schema === 1 && receipt.head === trigger.head_sha && typeof receipt.mkdocs === 'boolean') {
      if (!receipt.mkdocs) return 'producer not selected';
      if (actual.status === 'completed' && receipt[`${role}_run`] === trigger.id
        && receipt[`${role}_attempt`] === trigger.run_attempt) return 'producer already observed';
    }
  }
  let job: any;
  for (let attempt = verdict.run_attempt; attempt >= 1; attempt--) {
    const population = read(`actions/runs/${verdict.id}/attempts/${attempt}/jobs?per_page=100`);
    requireEvidence(Number.isSafeInteger(population.total_count) && Array.isArray(population.jobs)
      && population.total_count === population.jobs.length && population.total_count <= 100,
    'verdict jobs are incomplete');
    const matches = population.jobs.filter((item: any) => item.name === 'verify');
    requireEvidence(matches.length <= 1, 'verdict job is duplicated');
    if (matches.length) { job = matches[0]; break; }
  }
  requireEvidence(job && Number.isSafeInteger(job.id) && job.id > 0 && job.run_id === verdict.id
    && job.head_sha === trigger.head_sha && job.status === 'completed', 'verdict job is unavailable');
  const check = read(`check-runs/${job.id}`);
  requireEvidence(check.id === job.id && check.name === 'verify' && check.head_sha === trigger.head_sha
    && check.app?.id === 15368 && check.check_suite?.id === verdict.check_suite_id,
  'verdict check producer differs');
  if (event.action === 'completed' && verdict.conclusion !== 'success'
    && Date.parse(job.started_at) >= Date.parse(actual.updated_at)) return 'completed failure already observed';
  rerun(job.id);
  return 'verdict rerun requested';
}

function main(): void {
  const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH ?? '', 'utf8'));
  const result = reconcile(path => api(path), event, run => verdictArtifact(path => api(path), path => api(path, true), run),
    job => { execFileSync('gh', ['api', '--method', 'POST', `repos/bijux/bijux-ui/actions/jobs/${job}/rerun`], { stdio: 'pipe' }); });
  process.stdout.write(result + '\n');
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
