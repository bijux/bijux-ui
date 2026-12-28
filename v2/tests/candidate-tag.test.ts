import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises';
import { delimiter, dirname, resolve } from 'node:path';
import { test } from 'node:test';
import { classifyCandidateTag } from '../tooling/candidate-tag.js';
import { promote } from '../tooling/promote-candidate.js';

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

test('the actual promotion command preserves a single manifest instead of creating an index', async () => {
  await mkdir('artifacts/candidate-promotion', { recursive: true });
  const root = await realpath(await mkdtemp(resolve('artifacts/candidate-promotion/command-')));
  const bin = resolve(root, 'bin'); await mkdir(bin);
  const state = resolve(root, 'commands.json');
  await writeFile(resolve(bin, 'docker'), `#!/usr/bin/env node
import fs from 'node:fs';
const args = process.argv.slice(2);
const path = process.env.BIJUX_PROMOTION_TEST_STATE;
const state = fs.existsSync(path) ? JSON.parse(fs.readFileSync(path, 'utf8')) : { calls: [] };
if (args[0] !== 'buildx' || args[1] !== 'imagetools') process.exit(91);
state.calls.push(args);
if (args[2] === 'create') {
  state.digest = args.includes('--prefer-index=false') ? process.env.BIJUX_PROMOTION_TEST_DIGEST : 'sha256:' + 'b'.repeat(64);
  fs.writeFileSync(path, JSON.stringify(state));
} else if (args[2] === 'inspect') {
  fs.writeFileSync(path, JSON.stringify(state));
  if (!state.digest) { process.stderr.write('ERROR: ' + args[3] + ': not found\\n'); process.exit(1); }
  process.stdout.write(JSON.stringify({ digest: state.digest }));
} else process.exit(92);
`, { mode: 0o755 });
  const catalogueBytes = await readFile('../tooling/advisories/node-releases.json');
  const catalogue = JSON.parse(catalogueBytes.toString()) as { releases: { image: string; source: string }[] };
  const scopes = ['workspace-lock', 'packed-consumers', 'browser-bundles', 'build-image', 'runtime-image', 'actions'];
  const report = { schema: 1, line: 'node', source: 'a'.repeat(40), image_id: 'sha256:' + 'c'.repeat(64), build_image_id: 'sha256:' + 'd'.repeat(64), observed_at: new Date().toISOString(),
    catalogue_sha256: createHash('sha256').update(catalogueBytes).digest('hex'), required_scopes: scopes, coverage: 'complete', disposition: 'eligible', errors: {},
    scopes: Object.fromEntries(scopes.map(name => [name, { source: 'a'.repeat(40), disposition: 'eligible', observed_at: new Date().toISOString(), scanned_at: new Date().toISOString(), database: { built: new Date().toISOString() } }])),
    retained_releases: Object.fromEntries(catalogue.releases.map(item => [item.image, { source: item.source, disposition: 'eligible', scanned_at: new Date().toISOString(), database: { built: new Date().toISOString() } }])) };
  const receipt = resolve(root, 'advisory.json'); const bytes = JSON.stringify(report); await writeFile(receipt, bytes);
  await writeFile(resolve(bin, 'gh'), `#!/usr/bin/env node
const source='a'.repeat(40);console.log(JSON.stringify(process.argv.at(-1).includes('/git/ref/')?{object:{sha:source}}:{total_count:1,workflow_runs:[{id:1,head_sha:source,head_branch:'main',event:'push',status:'completed',conclusion:'success'}]}));`, { mode: 0o755 });
  const environment = { ...process.env, PATH: [bin, dirname(process.execPath), process.env.PATH ?? ''].join(delimiter),
    GITHUB_REPOSITORY: 'bijux/bijux-ui', GITHUB_REF: 'refs/heads/main',
    BIJUX_EXPECTED_COMMIT: 'a'.repeat(40), BIJUX_OCI_IMAGE: 'ghcr.io/bijux/bijux-ui@' + digest,
    BIJUX_EXPECTED_IMAGE_ID: report.image_id, BIJUX_NODE_ADVISORY_RECEIPT: receipt,
    BIJUX_NODE_ADVISORY_SHA256: createHash('sha256').update(bytes).digest('hex'),
    BIJUX_PROMOTION_TEST_STATE: state, BIJUX_PROMOTION_TEST_DIGEST: digest };
  const command = spawnSync(process.execPath, [resolve('tooling/promote-candidate.ts')], { encoding: 'utf8', env: environment });
  assert.equal(command.status, 0, command.stderr);
  const observed = JSON.parse(await readFile(state, 'utf8')) as { calls: string[][]; digest: string };
  assert.equal(observed.digest, digest);
  assert.deepEqual(observed.calls.map(args => args[2]), ['inspect', 'create', 'inspect']);
  assert.deepEqual(observed.calls[1], ['buildx', 'imagetools', 'create', '--prefer-index=false', '--tag', tag, 'ghcr.io/bijux/bijux-ui@' + digest]);
});

test('inspection cannot cross advisory freshness or current-source admission before creation', async () => {
  for (const reason of ['source advanced', 'advisory stale']) {
    let changed = false; let creates = 0;
    await assert.rejects(promote('ghcr.io/bijux/bijux-ui@' + digest, 'a'.repeat(40), async () => { if (changed) throw new Error(reason); },
      value => { changed = true; return { status: 1, stdout: '', stderr: 'ERROR: ' + value + ': not found' }; },
      () => { creates++; }), new RegExp(reason));
    assert.equal(creates, 0);
  }
});
