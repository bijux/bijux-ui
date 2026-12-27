import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assertSpdxDocument, assertVerifiedAttestation } from '../tooling/candidate-attestation.js';

const digest = `sha256:${'a'.repeat(64)}`;
const run = 'https://github.com/bijux/bijux-ui/actions/runs/123/attempts/1';
const type = 'https://spdx.dev/Document/v2.3';
const sbom = { spdxVersion: 'SPDX-2.3', SPDXID: 'SPDXRef-DOCUMENT', name: 'ui',
  documentNamespace: 'https://example.org/ui', packages: [{ name: 'renderer' }] };
const evidence = () => [{ verificationResult: {
  signature: { certificate: { runInvocationURI: run } },
  statement: { predicateType: type, predicate: sbom,
    subject: [{ name: 'ghcr.io/bijux/bijux-ui', digest: { sha256: 'a'.repeat(64) } }] },
} }];

test('requires the exact digest, attempt and SBOM in verified evidence', () => {
  assert.doesNotThrow(() => assertSpdxDocument(sbom));
  assert.throws(() => assertSpdxDocument({ ...sbom, packages: [] }));
  assert.doesNotThrow(() => assertVerifiedAttestation(evidence(), digest, type, run, sbom));
  assert.throws(() => assertVerifiedAttestation(evidence(), `sha256:${'b'.repeat(64)}`, type, run, sbom));
  assert.throws(() => assertVerifiedAttestation(evidence(), digest, type, run.replace('/1', '/2'), sbom));
  assert.throws(() => assertVerifiedAttestation(evidence(), digest, type, run, { ...sbom, packages: [] }));
  assert.throws(() => assertVerifiedAttestation([], digest, type, run, sbom));
  assert.throws(() => assertVerifiedAttestation(evidence(), digest, type, 'untrusted', sbom));
});
