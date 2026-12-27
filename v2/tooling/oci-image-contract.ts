const digest = /^sha256:[a-f0-9]{64}$/;
const revision = /^[a-f0-9]{40}$/;

/** Select either an exact staged digest or the locally built candidate for testing. */
export function selectImage(commit: string, local: string | undefined, remote: string | undefined,
                            imageId: string | undefined): { image?: string; pull: boolean } {
  if (!revision.test(commit)) throw new Error('source revision is invalid');
  if (local && remote) throw new Error('choose one OCI image source');
  if (local) {
    if (local !== `bijux-ui-candidate:${commit}` || !imageId || !digest.test(imageId)) {
      throw new Error('local candidate must be bound to its source and image ID');
    }
    return { image: local, pull: false };
  }
  if (remote) {
    if (!/^ghcr\.io\/bijux\/bijux-ui@sha256:[a-f0-9]{64}$/.test(remote)) {
      throw new Error('supplied OCI image must be the exact Bijux UI digest');
    }
    if (imageId && !digest.test(imageId)) throw new Error('expected image ID is invalid');
    return { image: remote, pull: true };
  }
  if (imageId) throw new Error('an image ID requires an explicit candidate');
  return { pull: false };
}

export function assertImageId(actual: string, expected: string | undefined): void {
  if (!digest.test(actual) || (expected !== undefined && actual !== expected)) {
    throw new Error('OCI image differs from the tested image ID');
  }
}
