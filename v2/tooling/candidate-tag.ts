const digestPattern = /^sha256:[a-f0-9]{64}$/;

/** An existing candidate is reusable only when it names the same immutable digest. */
export function classifyCandidateTag(status: number | null, stdout: string, stderr: string,
                                     tag: string, expected: string): 'existing' | 'missing' {
  if (!/^ghcr\.io\/bijux\/bijux-ui:0\.0\.0-candidate\.[a-f0-9]{12}$/.test(tag) || !digestPattern.test(expected)) {
    throw new Error('candidate tag or digest is invalid');
  }
  if (status === 0) {
    const manifest: unknown = JSON.parse(stdout);
    if (typeof manifest !== 'object' || manifest === null || !('digest' in manifest) || manifest.digest !== expected) {
      throw new Error('candidate tag already exists with a different digest');
    }
    return 'existing';
  }
  if (status === null) throw new Error('candidate tag inspection was unavailable');
  if (/unauthori[sz]ed|denied|forbidden|authentication/i.test(stderr)) {
    throw new Error('candidate tag inspection was not authorized');
  }
  const missing = `ERROR: ${tag}: not found`;
  if (stderr.trim() === missing || /\bmanifest unknown\b/i.test(stderr)) return 'missing';
  throw new Error('cannot determine candidate tag state');
}
