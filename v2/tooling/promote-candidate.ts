import { execFileSync, spawnSync } from 'node:child_process';
import { classifyCandidateTag } from './candidate-tag.ts';

const image = process.env.BIJUX_OCI_IMAGE ?? '';
const commit = process.env.BIJUX_EXPECTED_COMMIT ?? '';
if (!/^ghcr\.io\/bijux\/bijux-ui@sha256:[a-f0-9]{64}$/.test(image) || !/^[a-f0-9]{40}$/.test(commit)) {
  throw new Error('candidate image digest or source commit is invalid');
}
const digest = image.slice(image.indexOf('@') + 1);
const tag = `ghcr.io/bijux/bijux-ui:0.0.0-candidate.${commit.slice(0, 12)}`;
const inspect = () => spawnSync('docker', ['buildx', 'imagetools', 'inspect', tag, '--format', '{{json .Manifest}}'], { encoding: 'utf8' });
const existing = inspect();
if (existing.error) throw existing.error;
if (classifyCandidateTag(existing.status, existing.stdout, existing.stderr, tag, digest) === 'existing') {
  process.stdout.write(`Candidate already exists: ${tag} @ ${digest}\n`);
  process.exit(0);
}
execFileSync('docker', ['buildx', 'imagetools', 'create', '--prefer-index=false', '--tag', tag, image], { stdio: 'inherit' });
const promoted = inspect();
if (promoted.error || promoted.status !== 0) throw new Error('cannot inspect promoted candidate tag');
const manifest: unknown = JSON.parse(promoted.stdout);
if (typeof manifest !== 'object' || manifest === null || !('digest' in manifest) || manifest.digest !== digest) {
  throw new Error('candidate tag does not resolve to the tested digest');
}
process.stdout.write(`Candidate promoted: ${tag} @ ${digest}\n`);
