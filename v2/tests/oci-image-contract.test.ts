import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assertImageId, selectImage } from '../tooling/oci-image-contract.js';

const commit = 'a'.repeat(40);
const id = `sha256:${'b'.repeat(64)}`;
const image = `ghcr.io/bijux/bijux-ui@sha256:${'c'.repeat(64)}`;

test('local and staged tests bind the image to the requested source and ID', () => {
  assert.deepEqual(selectImage(commit, `bijux-ui-candidate:${commit}`, undefined, id),
    { image: `bijux-ui-candidate:${commit}`, pull: false });
  assert.deepEqual(selectImage(commit, undefined, image, id), { image, pull: true });
  assert.doesNotThrow(() => assertImageId(id, id));
  assert.throws(() => selectImage(commit, `bijux-ui-candidate:${'d'.repeat(40)}`, undefined, id));
  assert.throws(() => selectImage(commit, `bijux-ui-candidate:${commit}`, undefined, undefined));
  assert.throws(() => selectImage(commit, `bijux-ui-candidate:${commit}`, image, id));
  assert.throws(() => selectImage(commit, undefined, 'ghcr.io/bijux/bijux-ui:latest', id));
  assert.throws(() => assertImageId(`sha256:${'d'.repeat(64)}`, id));
});
