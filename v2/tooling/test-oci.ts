import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { assertImageId, selectImage } from './oci-image-contract.ts';

const uid = process.getuid?.();
const gid = process.getgid?.();
if (uid === undefined || gid === undefined || uid === 0) throw new Error('OCI contract test requires a non-root POSIX user');
await mkdir('artifacts/oci-fixtures', { recursive: true });
const project = await mkdtemp(resolve('artifacts/oci-fixtures/project-'));
await mkdir(resolve(project, 'docs'));
await mkdir(resolve(project, 'artifacts'));
await writeFile(resolve(project, 'docs/index.md'), '# OCI example\n');
const revision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
if (process.env.BIJUX_EXPECTED_COMMIT && revision !== process.env.BIJUX_EXPECTED_COMMIT) {
  throw new Error('checkout does not match the expected source commit');
}
const expectedId = process.env.BIJUX_EXPECTED_IMAGE_ID;
const selected = selectImage(revision, process.env.BIJUX_LOCAL_OCI_IMAGE, process.env.BIJUX_OCI_IMAGE, expectedId);
const image = selected.image ?? `bijux-ui-contract:${randomBytes(8).toString('hex')}`;
if (selected.pull) execFileSync('docker', ['pull', '--platform', 'linux/amd64', image], { stdio: 'inherit' });
else if (!selected.image) execFileSync('docker', ['build', '--build-arg', `VCS_REF=${revision}`, '--tag', image, '.'], { stdio: 'inherit' });
const imageId = () => execFileSync('docker', ['image', 'inspect', '--format', '{{.Id}}', image], { encoding: 'utf8' }).trim();
const testedId = imageId();
assertImageId(testedId, expectedId);
const user = execFileSync('docker', ['image', 'inspect', '--format', '{{.Config.User}}', image], { encoding: 'utf8' }).trim();
assert.equal(user, 'node');
const imageRevision = execFileSync('docker', ['image', 'inspect', '--format', '{{ index .Config.Labels "org.opencontainers.image.revision" }}', image], { encoding: 'utf8' }).trim();
assert.equal(imageRevision, revision);
const run = (args: string[]) => spawnSync('docker', [
  'run', '--rm', '--network', 'none', '--read-only', '--user', `${uid}:${gid}`,
  '--mount', `type=bind,src=${project},dst=/project,readonly`,
  '--mount', `type=bind,src=${resolve(project, 'artifacts')},dst=/project/artifacts`,
  testedId, ...args,
], { encoding: 'utf8' });
const version = run(['--version']);
assert.equal(version.status, 0, version.stderr);
const manifest: unknown = JSON.parse(await readFile('packages/cli/package.json', 'utf8'));
if (typeof manifest !== 'object' || manifest === null || !('version' in manifest) || typeof manifest.version !== 'string') {
  throw new Error('CLI version is missing');
}
assert.equal(version.stdout, `bijux-ui ${manifest.version}\n`);
const build = run(['build', '--project', '/project', '--output', 'artifacts/site']);
assert.equal(build.status, 0, build.stderr);
const check = run(['check', '--project', '/project', '--site', 'artifacts/site']);
assert.equal(check.status, 0, check.stderr);
await writeFile(resolve(project, 'docs/index.md'), '# Changed\n');
const stale = run(['check', '--project', '/project', '--site', 'artifacts/site']);
assert.equal(stale.error, undefined);
assert.notEqual(stale.status, null);
assert.notEqual(stale.status, 0);
assert.match(stale.stderr, /stale|modified/);
assertImageId(imageId(), testedId);
process.stdout.write('OCI build, read-only source, non-root execution and stale-output checks passed.\n');
