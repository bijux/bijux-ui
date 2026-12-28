import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { parse } from 'yaml';

const record = (value: unknown): Record<string, unknown> => {
  assert.ok(typeof value === 'object' && value !== null && !Array.isArray(value));
  return value as Record<string, unknown>;
};
const steps = (job: Record<string, unknown>): Record<string, unknown>[] => {
  assert.ok(Array.isArray(job.steps));
  return job.steps.map(record);
};
const run = (items: Record<string, unknown>[], value: string): number =>
  items.findIndex((step) => step.run === value);

test('candidate builds and tests with read-only permissions before publication', async () => {
  const workflow = record(parse(await readFile('../.github/workflows/candidate.yml', 'utf8')) as unknown);
  assert.deepEqual(Object.keys(record(workflow.on)), ['workflow_dispatch']);
  const inputs = record(record(record(workflow.on).workflow_dispatch).inputs);
  for (const name of ['recovery_image', 'recovery_commit', 'recovery_run', 'recovery_attempt']) {
    assert.equal(record(inputs[name]).required, true);
  }
  assert.deepEqual(record(workflow.permissions), {});
  const jobs = record(workflow.jobs);
  const build = record(jobs.build);
  const stage = record(jobs.stage);
  const verify = record(jobs.verify);
  const recovery = record(jobs.recovery);
  const promote = record(jobs.promote);
  assert.equal(build.if, "github.repository == 'bijux/bijux-ui' && github.ref == 'refs/heads/main'");
  assert.deepEqual(record(build.permissions), { contents: 'read', actions: 'read' });
  assert.deepEqual(record(verify.permissions), { contents: 'read', packages: 'read', attestations: 'read' });
  assert.deepEqual(record(recovery.permissions), { contents: 'read', packages: 'read', attestations: 'read' });
  assert.deepEqual(record(stage.permissions), { contents: 'read', packages: 'write', attestations: 'write', 'id-token': 'write' });
  assert.deepEqual(record(promote.permissions), { contents: 'read', actions: 'read', packages: 'write', attestations: 'read' });
  assert.equal(stage.needs, 'build');
  assert.deepEqual(verify.needs, ['build', 'stage']);
  assert.deepEqual(promote.needs, ['build', 'stage', 'verify', 'recovery']);
  for (const job of [build, stage, verify, recovery, promote]) {
    for (const step of steps(job)) {
      if (typeof step.uses === 'string') assert.match(step.uses, /@[a-f0-9]{40}$/);
    }
  }
  for (const job of [stage, promote]) {
    assert.ok(steps(job).every((step) => typeof step.run !== 'string' ||
      !/\bnpm (?:ci|install|run build|test|run test)/.test(step.run)), 'write jobs must not install, build or test');
  }
  const builder = steps(build);
  const buildImage = builder.findIndex((step) => step.id === 'image');
  const testImage = run(builder, 'npm run test:oci');
  const archive = builder.findIndex((step) => step.id === 'archive');
  assert.ok(buildImage >= 0 && buildImage < testImage && testImage < archive);
  assert.equal(record(builder[testImage]?.env).BIJUX_EXPECTED_IMAGE_ID, '${{ steps.image.outputs.image_id }}');
  assert.ok(String(builder[archive]?.run).includes('docker save --output artifacts/candidate/image.tar'));
  const staging = steps(stage);
  const stageImage = record(staging.find((step) => step.id === 'image'));
  assert.ok(String(stageImage.run).includes('sha256sum --check'));
  assert.equal(record(stageImage.env).EXPECTED_IMAGE, '${{ needs.build.outputs.image_id }}');
  assert.equal(record(stageImage.env).EXPECTED_ARCHIVE, '${{ needs.build.outputs.archive_sha }}');
  const attestations = staging.filter((step) => typeof step.uses === 'string' && step.uses.startsWith('actions/attest@'));
  assert.equal(attestations.length, 2);
  assert.ok(attestations.every((step) => record(step.with)['push-to-registry'] === true &&
    record(step.with)['subject-name'] === 'ghcr.io/bijux/bijux-ui' &&
    record(step.with)['subject-digest'] === '${{ steps.image.outputs.digest }}'));
  assert.equal(attestations.filter((step) => 'sbom-path' in record(step.with)).length, 1);
  const verification = steps(verify);
  const testDigest = run(verification, 'npm run test:oci');
  const verifyEvidence = run(verification, 'node tooling/verify-candidate.ts');
  const receipt = verification.findIndex((step) => step.id === 'verified');
  assert.ok(testDigest >= 0 && testDigest < verifyEvidence && verifyEvidence < receipt);
  const recoverySteps = steps(recovery);
  assert.ok(run(recoverySteps, 'node tooling/verify-recovery.ts') >= 0);
  assert.ok(run(recoverySteps, 'node tooling/verify-recovery.ts') < recoverySteps.findIndex((step) => step.id === 'receipt'));
  const recoveryArtifact = recoverySteps.find((step) => typeof step.uses === 'string' && step.uses.startsWith('actions/upload-artifact@'));
  assert.equal(record(recoveryArtifact?.with)['retention-days'], 90);
  const publication = steps(promote);
  const reverify = run(publication, 'node tooling/verify-candidate.ts');
  const admission = run(publication, 'node tooling/admit-candidate.ts');
  const promotion = run(publication, 'node tooling/promote-candidate.ts');
  assert.ok(reverify >= 0 && reverify < admission && admission < promotion);
  assert.equal(record(promote.env).VERIFIED_DIGEST, '${{ needs.verify.outputs.digest }}');
  assert.equal(record(promote.env).RECOVERY_IMAGE, '${{ needs.recovery.outputs.image }}');
  assert.ok(publication.some((step) => step.run === 'test "${BIJUX_OCI_IMAGE#*@}" = "$VERIFIED_DIGEST"'));
  const promotionArtifact = publication.find((step) => typeof step.uses === 'string' && step.uses.startsWith('actions/upload-artifact@'));
  assert.equal(record(promotionArtifact?.with)['retention-days'], 90);
  const advisory = builder.findIndex(step => step.id === 'advisory');
  assert.ok(testImage < advisory && advisory < archive, 'same tested runtime is scanned before original archive transfer');
  assert.equal(record(builder[advisory]?.env).IMAGE_ID, '${{ steps.image.outputs.image_id }}');
  assert.equal(record(builder[advisory]?.env).BUILD_ID, '${{ steps.image.outputs.build_id }}');
  assert.equal(record(promote.env).BIJUX_NODE_ADVISORY_SHA256, '${{ needs.build.outputs.advisory_sha }}');
  assert.ok(publication.some(step => typeof step.uses === 'string' && step.uses.startsWith('actions/download-artifact@')
    && record(step.with).name === 'node-advisory-admission-${{ github.run_id }}-${{ github.run_attempt }}'));

});

test('continuing Node collection is manual or scheduled and has no publishing permissions', async () => {
  const workflow = parse(await readFile('../.github/workflows/node-advisories.yml', 'utf8'));
  assert.deepEqual(Object.keys(workflow.on).sort(), ['schedule', 'workflow_dispatch']);
  assert.deepEqual(workflow.permissions, { contents: 'read' });
  const job = workflow.jobs.advisories;
  assert.equal(job.if, "github.repository_id == '1494041149' && github.repository_owner_id == '222414480' && github.ref == 'refs/heads/main'");
  assert.equal(job.permissions, undefined);
  const prepare = job.steps.findIndex((step: any) => step.run === 'node tooling/prepare-artifacts.ts' && step['working-directory'] === 'v2');
  const collect = job.steps.findIndex((step: any) => typeof step.run === 'string' && step.run.includes('advisories/node.ts collect'));
  assert.ok(prepare >= 0 && prepare < collect, 'the physical artifact root and public v2 link exist before package collection');
  assert.ok(job.steps.every((step: any) => !step.uses || /@[a-f0-9]{40}$/.test(step.uses)));
  assert.ok(job.steps.every((step: any) => !step.run || !/docker (?:push|login)|imagetools create/.test(step.run)));
  const scanner = job.steps.find((step: any) => step.id === 'scanner');
  assert.equal(scanner.with['cache-db'], 'false');
});
