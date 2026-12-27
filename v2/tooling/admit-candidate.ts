import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Bind the build context to the exact clean checkout being admitted. */
export function assertCleanCheckout(expected: string, actual: string, status: string): void {
  if (!/^[a-f0-9]{40}$/.test(expected) || actual !== expected || status.trim() !== '') {
    throw new Error('candidate checkout is changed or differs from the requested commit');
  }
}

/** Require the latest main-branch verification for the exact candidate commit. */
export function assertCandidateEligible(expected: string, currentMain: string, response: unknown): void {
  if (!/^[a-f0-9]{40}$/.test(expected) || currentMain !== expected) throw new Error('candidate is not current main');
  if (!isRecord(response) || typeof response.total_count !== 'number' || response.total_count > 100 || !Array.isArray(response.workflow_runs)) {
    throw new Error('verification history is incomplete');
  }
  if (response.total_count !== response.workflow_runs.length) throw new Error('verification history is incomplete');
  const runs = response.workflow_runs.filter((run: unknown): run is Record<string, unknown> =>
    isRecord(run) && run.head_sha === expected && run.head_branch === 'main' && run.event === 'push');
  if (!runs.length || runs.some((run) => typeof run.id !== 'number')) throw new Error('main verification is missing');
  runs.sort((a, b) => Number(b.id) - Number(a.id));
  const latest = runs[0];
  if (!latest || latest.status !== 'completed' || latest.conclusion !== 'success') throw new Error('latest main verification did not pass');
}

function main(): void {
  const expected = process.env.BIJUX_EXPECTED_COMMIT ?? '';
  if (process.env.GITHUB_REPOSITORY !== 'bijux/bijux-ui' || process.env.GITHUB_REF !== 'refs/heads/main') {
    throw new Error('candidate publication is restricted to bijux/bijux-ui main');
  }
  const actual = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const status = execFileSync('git', ['status', '--porcelain', '--untracked-files=all'], { encoding: 'utf8' });
  assertCleanCheckout(expected, actual, status);
  const ref: unknown = JSON.parse(execFileSync('gh', ['api', 'repos/bijux/bijux-ui/git/ref/heads/main'], { encoding: 'utf8' }));
  if (!isRecord(ref) || !isRecord(ref.object) || typeof ref.object.sha !== 'string') throw new Error('main reference is unavailable');
  const response: unknown = JSON.parse(execFileSync('gh', ['api', `repos/bijux/bijux-ui/actions/workflows/verify.yml/runs?head_sha=${expected}&event=push&per_page=100`], { encoding: 'utf8' }));
  assertCandidateEligible(expected, ref.object.sha, response);
  process.stdout.write(`Accepted main verification for ${expected}.\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { main(); } catch (error: unknown) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
