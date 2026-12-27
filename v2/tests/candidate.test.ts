import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assertCandidateEligible } from '../tooling/admit-candidate.js';

const commit = 'a'.repeat(40);
const run = (id: number, status: string, conclusion: string | null) => ({
  id, status, conclusion, head_sha: commit, head_branch: 'main', event: 'push',
});

test('requires a current main commit and latest successful push verification', () => {
  assert.doesNotThrow(() => assertCandidateEligible(commit, commit, { total_count: 2, workflow_runs: [run(1, 'completed', 'failure'), run(2, 'completed', 'success')] }));
  assert.throws(() => assertCandidateEligible(commit, 'b'.repeat(40), { total_count: 1, workflow_runs: [run(1, 'completed', 'success')] }));
  assert.throws(() => assertCandidateEligible(commit, commit, { total_count: 2, workflow_runs: [run(1, 'completed', 'success'), run(2, 'in_progress', null)] }));
  assert.throws(() => assertCandidateEligible(commit, commit, { total_count: 0, workflow_runs: [] }));
  assert.throws(() => assertCandidateEligible(commit, commit, { total_count: 101, workflow_runs: [run(1, 'completed', 'success')] }));
  assert.throws(() => assertCandidateEligible(commit, commit, { total_count: 2, workflow_runs: [run(1, 'completed', 'success')] }));
  assert.throws(() => assertCandidateEligible(commit, commit, { total_count: 1, workflow_runs: [{ ...run(1, 'completed', 'success'), event: 'pull_request' }] }));
});
