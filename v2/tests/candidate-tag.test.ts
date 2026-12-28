import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { delimiter, dirname, resolve } from 'node:path';
import { test } from 'node:test';
import { classifyCandidateTag } from '../tooling/candidate-tag.js';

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
  const root = await mkdtemp(resolve('artifacts/candidate-promotion/command-'));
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
  const command = spawnSync(process.execPath, [resolve('tooling/promote-candidate.ts')], {
    encoding: 'utf8', env: { ...process.env, PATH: [bin, dirname(process.execPath), process.env.PATH ?? ''].join(delimiter),
      BIJUX_EXPECTED_COMMIT: 'a'.repeat(40), BIJUX_OCI_IMAGE: 'ghcr.io/bijux/bijux-ui@' + digest,
      BIJUX_PROMOTION_TEST_STATE: state, BIJUX_PROMOTION_TEST_DIGEST: digest },
  });
  assert.equal(command.status, 0, command.stderr);
  const observed = JSON.parse(await readFile(state, 'utf8')) as { calls: string[][]; digest: string };
  assert.equal(observed.digest, digest);
  assert.deepEqual(observed.calls.map(args => args[2]), ['inspect', 'create', 'inspect']);
  assert.deepEqual(observed.calls[1], ['buildx', 'imagetools', 'create', '--prefer-index=false', '--tag', tag, 'ghcr.io/bijux/bijux-ui@' + digest]);
});
