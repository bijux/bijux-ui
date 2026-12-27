import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { assertVerifiedAttestation } from './candidate-attestation.ts';
import { assertImageId } from './oci-image-contract.ts';

const image = process.env.BIJUX_OCI_IMAGE ?? '';
const commit = process.env.BIJUX_EXPECTED_COMMIT ?? '';
const imageId = process.env.BIJUX_EXPECTED_IMAGE_ID ?? '';
const runId = process.env.GITHUB_RUN_ID ?? '';
const attempt = process.env.GITHUB_RUN_ATTEMPT ?? '';
if (!/^ghcr\.io\/bijux\/bijux-ui@sha256:[a-f0-9]{64}$/.test(image) || !/^[a-f0-9]{40}$/.test(commit)
    || !/^sha256:[a-f0-9]{64}$/.test(imageId) || !/^[0-9]+$/.test(runId) || !/^[0-9]+$/.test(attempt)) {
  throw new Error('candidate image, source, image ID or workflow attempt is invalid');
}
const digest = image.slice(image.indexOf('@') + 1);
const runUrl = `https://github.com/bijux/bijux-ui/actions/runs/${runId}/attempts/${attempt}`;
const common = ['--repo', 'bijux/bijux-ui', '--signer-workflow', 'bijux/bijux-ui/.github/workflows/candidate.yml', '--source-digest', commit, '--source-ref', 'refs/heads/main'];
const verify = (args: string[]): unknown => {
  try {
    return JSON.parse(execFileSync('gh',
      ['attestation', 'verify', `oci://${image}`, ...common, ...args, '--format', 'json'],
      { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })) as unknown;
  } catch {
    throw new Error('attestation verification failed or returned unavailable evidence');
  }
};
assertVerifiedAttestation(verify([]), digest, 'https://slsa.dev/provenance/v1', runUrl);
const sbom: unknown = JSON.parse(await readFile('artifacts/candidate-sbom.spdx.json', 'utf8'));
if (typeof sbom !== 'object' || sbom === null || !('spdxVersion' in sbom)
    || typeof sbom.spdxVersion !== 'string' || !/^SPDX-[0-9]+\.[0-9]+$/.test(sbom.spdxVersion)) {
  throw new Error('candidate SBOM is not a supported SPDX document');
}
const predicateType = `https://spdx.dev/Document/v${sbom.spdxVersion.slice(5)}`;
assertVerifiedAttestation(verify(['--predicate-type', predicateType]), digest, predicateType, runUrl, sbom);
await mkdir('artifacts/candidate', { recursive: true });
const config = await mkdtemp(resolve('artifacts/candidate/docker-config-'));
const environment: NodeJS.ProcessEnv = { ...process.env, DOCKER_CONFIG: config };
if (!environment.DOCKER_HOST) {
  environment.DOCKER_HOST = execFileSync('docker', ['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}'],
    { encoding: 'utf8' }).trim();
}
delete environment.DOCKER_CONTEXT;
delete environment.GH_TOKEN;
delete environment.DOCKER_AUTH_CONFIG;
delete environment.REGISTRY_AUTH_FILE;
execFileSync('docker', ['pull', '--platform', 'linux/amd64', image], { env: environment, stdio: 'inherit' });
const details = execFileSync('docker', ['image', 'inspect', '--format', '{{.Id}} {{.Os}}/{{.Architecture}}', image],
  { env: environment, encoding: 'utf8' }).trim().split(' ');
assertImageId(details[0] ?? '', imageId);
if (details[1] !== 'linux/amd64') throw new Error('candidate platform differs from the tested platform');
process.stdout.write('Candidate provenance, SBOM attestation and anonymous pull verified.\n');
