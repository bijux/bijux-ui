import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { parse } from 'yaml';

const record = (value: unknown): Record<string, unknown> => {
  assert.ok(typeof value === 'object' && value !== null && !Array.isArray(value));
  return value as Record<string, unknown>;
};

test('candidate publication is manually dispatched on main and gates promotion', async () => {
  const workflow = record(parse(await readFile('../.github/workflows/candidate.yml', 'utf8')) as unknown);
  assert.deepEqual(Object.keys(record(workflow.on)), ['workflow_dispatch']);
  const job = record(record(workflow.jobs).candidate);
  assert.equal(job.if, "github.repository == 'bijux/bijux-ui' && github.ref == 'refs/heads/main'");
  assert.ok(Array.isArray(job.steps));
  const steps = job.steps.map(record);
  for (const step of steps) {
    if (typeof step.uses === 'string') assert.match(step.uses, /@[a-f0-9]{40}$/);
  }
  const index = (name: string): number => steps.findIndex((step) => step.run === name);
  const admission = index('node tooling/admit-candidate.ts');
  const image = steps.findIndex((step) => step.id === 'image');
  const testImage = index('npm run test:oci');
  const verification = index('node tooling/verify-candidate.ts');
  const promotion = index('node tooling/promote-candidate.ts');
  const secondAdmission = steps.findIndex((step, position) => position > verification && step.run === 'node tooling/admit-candidate.ts');
  assert.ok(admission >= 0 && admission < image && image < testImage && testImage < verification && verification < secondAdmission && secondAdmission < promotion);
  const attestations = steps.filter((step) => typeof step.uses === 'string' && step.uses.startsWith('actions/attest@'));
  assert.equal(attestations.length, 2);
  assert.ok(attestations.every((step) => record(step.with)['push-to-registry'] === true));
  assert.ok(attestations.every((step) => steps.indexOf(step) < verification
    && record(step.with)['subject-name'] === 'ghcr.io/bijux/bijux-ui'
    && record(step.with)['subject-digest'] === '${{ steps.image.outputs.digest }}'));
  assert.equal(attestations.filter((step) => 'sbom-path' in record(step.with)).length, 1);
  const sbom = steps.findIndex((step) => typeof step.uses === 'string' && step.uses.startsWith('anchore/sbom-action@'));
  assert.ok(sbom > testImage && sbom < verification);
});
