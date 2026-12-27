import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { assertSpdxDocument, assertVerifiedAttestation } from './candidate-attestation.ts';

const image = process.env.BIJUX_RECOVERY_IMAGE ?? '';
const commit = process.env.BIJUX_RECOVERY_COMMIT ?? '';
const runId = process.env.BIJUX_RECOVERY_RUN_ID ?? '';
const attempt = process.env.BIJUX_RECOVERY_RUN_ATTEMPT ?? '';
if (!/^ghcr\.io\/bijux\/bijux-ui@sha256:[a-f0-9]{64}$/.test(image) || !/^[a-f0-9]{40}$/.test(commit) ||
    !/^[0-9]+$/.test(runId) || !/^[0-9]+$/.test(attempt)) {
  throw new Error('recovery image, source or workflow attempt is invalid');
}
const digest = image.slice(image.indexOf('@') + 1);
const runUrl = `https://github.com/bijux/bijux-ui/actions/runs/${runId}/attempts/${attempt}`;
const type = 'https://spdx.dev/Document/v2.3';
let evidence: unknown;
try {
  evidence = JSON.parse(execFileSync('gh', ['attestation', 'verify', `oci://${image}`,
    '--repo', 'bijux/bijux-ui', '--signer-workflow', 'bijux/bijux-ui/.github/workflows/candidate.yml',
    '--source-digest', commit, '--source-ref', 'refs/heads/main', '--predicate-type', type, '--format', 'json'],
  { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })) as unknown;
} catch {
  throw new Error('recovery SBOM attestation is unavailable or invalid');
}
assertVerifiedAttestation(evidence, digest, type, runUrl);
if (!Array.isArray(evidence)) throw new Error('recovery SBOM evidence is invalid');
let sbom: unknown;
for (const item of evidence) {
  try {
    assertVerifiedAttestation([item], digest, type, runUrl);
    sbom = item.verificationResult.statement.predicate as unknown;
    assertSpdxDocument(sbom);
    break;
  } catch { /* An unrelated or incomplete verified statement cannot establish recovery. */ }
}
assertSpdxDocument(sbom);

await mkdir('artifacts/recovery', { recursive: true });
const directory = await mkdtemp(resolve('artifacts/recovery/verified-'));
await mkdir(resolve(directory, 'artifacts'), { recursive: true });
const sbomText = JSON.stringify(sbom);
await writeFile(resolve(directory, 'artifacts/candidate-sbom.spdx.json'), sbomText);
const dockerConfig = await mkdtemp(resolve(directory, 'docker-config-'));
const environment: NodeJS.ProcessEnv = { ...process.env, DOCKER_CONFIG: dockerConfig };
if (!environment.DOCKER_HOST) {
  environment.DOCKER_HOST = execFileSync('docker', ['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}'],
    { encoding: 'utf8' }).trim();
}
delete environment.DOCKER_CONTEXT;
delete environment.GH_TOKEN;
delete environment.DOCKER_AUTH_CONFIG;
delete environment.REGISTRY_AUTH_FILE;
execFileSync('docker', ['pull', '--platform', 'linux/amd64', image], { env: environment, stdio: 'inherit' });
const imageId = execFileSync('docker', ['image', 'inspect', '--format', '{{.Id}}', image],
  { env: environment, encoding: 'utf8' }).trim();
execFileSync(process.execPath, [resolve('tooling/verify-candidate.ts')], {
  cwd: directory, stdio: 'inherit', env: { ...process.env, BIJUX_OCI_IMAGE: image,
    BIJUX_EXPECTED_COMMIT: commit, BIJUX_EXPECTED_IMAGE_ID: imageId,
    BIJUX_ATTESTATION_RUN_ID: runId, BIJUX_ATTESTATION_RUN_ATTEMPT: attempt },
});

const uid = process.getuid?.();
const gid = process.getgid?.();
if (uid === undefined || gid === undefined || uid === 0) throw new Error('recovery requires a non-root POSIX user');
const project = resolve(directory, 'project');
await mkdir(resolve(project, 'docs'), { recursive: true });
await mkdir(resolve(project, 'artifacts'), { recursive: true });
await writeFile(resolve(project, 'docs/index.md'), '# Recovery fixture\n');
const run = (args: string[]): void => {
  execFileSync('docker', ['run', '--rm', '--platform', 'linux/amd64', '--network', 'none', '--read-only',
    '--user', `${uid}:${gid}`, '--mount', `type=bind,src=${project},dst=/project,readonly`,
    '--mount', `type=bind,src=${resolve(project, 'artifacts')},dst=/project/artifacts`, image, ...args],
  { env: environment, stdio: 'inherit' });
};
run(['build', '--project', '/project', '--output', 'artifacts/site']);
run(['check', '--project', '/project', '--site', 'artifacts/site']);
const receipt = { image, imageId, source: commit, attestationRun: runUrl,
  sbomSha256: createHash('sha256').update(sbomText).digest('hex'),
  selectedBy: process.env.GITHUB_ACTOR ?? null, triggeredBy: process.env.GITHUB_TRIGGERING_ACTOR ?? null,
  verifiedAt: new Date().toISOString() };
await writeFile(resolve(directory, 'receipt.json'), JSON.stringify(receipt, null, 2) + '\n');
process.stdout.write(`Recovered and verified ${image}.\n`);
