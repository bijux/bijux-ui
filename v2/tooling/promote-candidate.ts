import { execFileSync, spawnSync } from 'node:child_process';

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
if (existing.status === 0) {
  const manifest: unknown = JSON.parse(existing.stdout);
  if (typeof manifest !== 'object' || manifest === null || !('digest' in manifest) || manifest.digest !== digest) {
    throw new Error('candidate tag already exists with a different digest');
  }
  process.stdout.write(`Candidate already exists: ${tag} @ ${digest}\n`);
  process.exit(0);
}
if (!/manifest unknown|not found/i.test(existing.stderr)) throw new Error(`cannot determine candidate tag state: ${existing.stderr}`);
execFileSync('docker', ['buildx', 'imagetools', 'create', '--tag', tag, image], { stdio: 'inherit' });
const promoted = inspect();
if (promoted.error || promoted.status !== 0) throw new Error('cannot inspect promoted candidate tag');
const manifest: unknown = JSON.parse(promoted.stdout);
if (typeof manifest !== 'object' || manifest === null || !('digest' in manifest) || manifest.digest !== digest) {
  throw new Error('candidate tag does not resolve to the tested digest');
}
process.stdout.write(`Candidate promoted: ${tag} @ ${digest}\n`);
