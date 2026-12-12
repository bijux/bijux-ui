import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const image = process.env.BIJUX_OCI_IMAGE ?? '';
const commit = process.env.BIJUX_EXPECTED_COMMIT ?? '';
if (!/^ghcr\.io\/bijux\/bijux-ui@sha256:[a-f0-9]{64}$/.test(image) || !/^[a-f0-9]{40}$/.test(commit)) {
  throw new Error('candidate image digest or source commit is invalid');
}
const common = ['--repo', 'bijux/bijux-ui', '--signer-workflow', 'bijux/bijux-ui/.github/workflows/candidate.yml', '--source-digest', commit, '--source-ref', 'refs/heads/main'];
execFileSync('gh', ['attestation', 'verify', `oci://${image}`, ...common], { stdio: 'inherit' });
const sbom: unknown = JSON.parse(await readFile('artifacts/candidate-sbom.spdx.json', 'utf8'));
if (typeof sbom !== 'object' || sbom === null || !('spdxVersion' in sbom)
    || typeof sbom.spdxVersion !== 'string' || !/^SPDX-[0-9]+\.[0-9]+$/.test(sbom.spdxVersion)) {
  throw new Error('candidate SBOM is not a supported SPDX document');
}
execFileSync('gh', ['attestation', 'verify', `oci://${image}`, ...common, '--predicate-type', `https://spdx.dev/Document/v${sbom.spdxVersion.slice(5)}`], { stdio: 'inherit' });
await mkdir('artifacts/candidate', { recursive: true });
const config = await mkdtemp(resolve('artifacts/candidate/docker-config-'));
const environment: NodeJS.ProcessEnv = { ...process.env, DOCKER_CONFIG: config };
delete environment.GH_TOKEN;
delete environment.DOCKER_AUTH_CONFIG;
delete environment.REGISTRY_AUTH_FILE;
execFileSync('docker', ['pull', '--platform', 'linux/amd64', image], { env: environment, stdio: 'inherit' });
process.stdout.write('Candidate provenance, SBOM attestation and anonymous pull verified.\n');
