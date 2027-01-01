/** Reconcile source-bound UI workflow evidence for the required check. */
export class Pending extends Error {}

export function requireEvidence(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

export function nodeVerdict(outcome: string): void {
  requireEvidence(outcome === 'success', 'Node execution did not reconcile successfully');
}

export function selectedRun(history: any, head: string, branch: string, event: string, path: string, headRepository: number): any {
  const runs = history.workflow_runs;
  requireEvidence(Number.isSafeInteger(history.total_count) && history.total_count >= 0 && history.total_count <= 100
    && Array.isArray(runs) && runs.length === history.total_count, 'workflow run history is incomplete');
  if (!runs.length) throw new Pending('matching workflow has not started');
  requireEvidence(runs.every((run: any) => Number.isSafeInteger(run.id) && run.id > 0 && run.head_sha === head
    && typeof run.head_branch === 'string' && run.event === event && run.path === path && run.repository?.id === 1494041149
    && Number.isSafeInteger(run.head_repository?.id) && run.head_repository.id > 0
    && Number.isSafeInteger(run.run_attempt) && run.run_attempt > 0),
  'workflow history contains foreign or invalid execution');
  requireEvidence(new Set(runs.map((run: any) => run.id)).size === runs.length, 'workflow run history contains duplicates');
  const matches = runs.filter((run: any) => run.head_branch === branch && run.head_repository.id === headRepository);
  if (!matches.length) throw new Pending('matching workflow has not started');
  const latest = matches.reduce((a: any, b: any) => a.id > b.id ? a : b);
  if (latest.status !== 'completed') throw new Pending('matching workflow has not finished');
  requireEvidence(latest.conclusion === 'success', 'latest matching workflow did not pass');
  return latest;
}

export function executionJob(population: any, run: any, head: string, name: string, history: any[] = []): any {
  requireEvidence(['node', 'integration'].includes(name) && Number.isSafeInteger(run.run_attempt)
    && run.run_attempt > 0 && run.run_attempt <= 20, 'execution role or attempt is invalid');
  requireEvidence(history.length === 0 || history.length === run.run_attempt - 1, 'execution attempt history is incomplete');
  let job: any;
  const identities = new Set<number>();
  for (const [index, item] of [...history, population].entries()) {
    const attempt = history.length ? index + 1 : run.run_attempt;
    const jobs = item?.jobs;
    requireEvidence(Number.isSafeInteger(item?.total_count) && Array.isArray(jobs)
      && item.total_count === jobs.length, 'execution job population is incomplete');
    const matches = jobs.filter((candidate: any) => candidate?.name === name);
    requireEvidence(matches.length <= 1, 'execution role is duplicated');
    if (!matches.length) continue;
    const candidate = matches[0];
    requireEvidence(Number.isSafeInteger(candidate.id) && candidate.id > 0 && !identities.has(candidate.id)
      && candidate.run_id === run.id && candidate.run_attempt === attempt && candidate.head_sha === head,
    'execution job identity differs');
    identities.add(candidate.id); job = candidate;
  }
  requireEvidence(job, 'execution role is missing');
  if (job.status !== 'completed') throw new Pending('execution has not finished: ' + name);
  requireEvidence(job.conclusion === 'success' && Array.isArray(job.steps), 'execution did not pass: ' + name);
  const steps = job.steps.filter((step: any) => step?.name === 'Reconcile current engine execution');
  requireEvidence(steps.length === 1 && steps[0].status === 'completed' && steps[0].conclusion === 'success',
    'execution parent and work reconciliation did not pass: ' + name);
  return job;
}

export function integrationJob(population: any, run: any, head: string, history: any[] = []): any {
  return executionJob(population, run, head, 'integration', history);
}

export function browserJob(population: any, run: any, head: string, expected: Set<string>): any {
  const jobs = population.jobs;
  requireEvidence(Number.isSafeInteger(population.total_count) && population.total_count > 0
    && population.total_count <= 100 && Array.isArray(jobs) && jobs.length === population.total_count,
  'browser job population is incomplete');
  requireEvidence(jobs.every((job: any) => Number.isSafeInteger(job.id) && job.id > 0 && job.run_id === run.id
    && job.run_attempt === run.run_attempt && job.head_sha === head && job.status === 'completed'
    && job.conclusion === 'success'), 'browser job did not pass in this attempt');
  const names = jobs.map((job: any) => job.name);
  requireEvidence(new Set(names).size === names.length && new Set(jobs.map((job: any) => job.id)).size === jobs.length
    && names.every((name: string) => expected.has(name)) && names.includes('mkdocs / navigation'),
  'browser job roles are missing, duplicated or foreign');
  if (run.run_attempt === 1) requireEvidence(names.length === expected.size, 'first browser attempt omitted an expected role');
  return jobs.find((job: any) => job.name === 'mkdocs / navigation');
}

export function producer(check: any, run: any, job: any, head: string): void {
  requireEvidence(Number.isSafeInteger(run.check_suite_id) && run.check_suite_id > 0
    && check.id === job.id && check.name === job.name && check.head_sha === head && check.status === 'completed'
    && check.conclusion === 'success' && check.app?.id === 15368 && check.check_suite?.id === run.check_suite_id,
  'check producer or suite differs from this execution');
}

export function browserReceipt(value: any, run: any, head: string, checkout: string, expectedRoles?: Set<string>): void {
  requireEvidence(value?.status === 'passed' && value.source_identity?.head === checkout,
    'browser evidence is incomplete or belongs to another checkout');
  const source = value.producer_envelope;
  requireEvidence(source?.source_head === checkout && source.workflow_run_id === String(run.id),
    'browser fixture producer differs from this execution');
  requireEvidence(Number.isSafeInteger(value.executed_cases) && value.executed_cases > 0, 'browser execution has no cases');
  for (const name of ['renderer_controls', 'persisted_native_reader', 'frontend_faults', 'publication_commands']) {
    requireEvidence(value[name]?.status === 'passed', 'browser control failed: ' + name);
  }
  if (run.run_attempt === 1) {
    requireEvidence(source.workflow_attempt === '1', 'browser producer belongs to a different attempt');
  } else {
    const recovery = value.workflow_input_admission;
    const collector = recovery?.collector;
    requireEvidence(collector?.run_id === run.id && collector.attempt === run.run_attempt
      && collector.head === head && collector.checkout_sha === checkout, 'browser recovery belongs to a different execution');
    requireEvidence(recovery.roles && typeof recovery.roles === 'object' && expectedRoles
      && Object.keys(recovery.roles).length === expectedRoles.size
      && Object.keys(recovery.roles).every(role => expectedRoles.has(role)), 'browser recovery roles are incomplete');
  }
}
