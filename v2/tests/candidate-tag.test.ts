import assert from 'node:assert/strict';
import { test } from 'node:test';
import { classifyCandidateTag } from '../tooling/candidate-tag.js';

const tag = 'ghcr.io/bijux/bijux-ui:0.0.0-candidate.aaaaaaaaaaaa';
const digest = `sha256:${'a'.repeat(64)}`;

test('candidate tag retries preserve existing and conflicting digests', () => {
  assert.equal(classifyCandidateTag(0, JSON.stringify({ digest }), '', tag, digest), 'existing');
  assert.equal(classifyCandidateTag(1, '', `ERROR: ${tag}: not found\n`, tag, digest), 'missing');
  assert.throws(() => classifyCandidateTag(0, JSON.stringify({ digest: `sha256:${'b'.repeat(64)}` }), '', tag, digest));
  assert.throws(() => classifyCandidateTag(1, '', 'unauthorized: not found', tag, digest));
  assert.throws(() => classifyCandidateTag(1, '', 'unauthorized: manifest unknown', tag, digest));
  assert.throws(() => classifyCandidateTag(null, '', '', tag, digest));
  assert.throws(() => classifyCandidateTag(0, '{', '', tag, digest));
});
