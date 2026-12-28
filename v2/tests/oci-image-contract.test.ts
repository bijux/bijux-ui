import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises';
import { delimiter, dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { assertImageId, selectImage } from '../tooling/oci-image-contract.js';

const commit = 'a'.repeat(40);
const id = `sha256:${'b'.repeat(64)}`;
const image = `ghcr.io/bijux/bijux-ui@sha256:${'c'.repeat(64)}`;

test('local and staged tests bind the image to the requested source and ID', () => {
  assert.deepEqual(selectImage(commit, `bijux-ui-candidate:${commit}`, undefined, id),
    { image: `bijux-ui-candidate:${commit}`, pull: false });
  assert.deepEqual(selectImage(commit, undefined, image, id), { image, pull: true });
  assert.doesNotThrow(() => assertImageId(id, id));
  assert.throws(() => selectImage(commit, `bijux-ui-candidate:${'d'.repeat(40)}`, undefined, id));
  assert.throws(() => selectImage(commit, `bijux-ui-candidate:${commit}`, undefined, undefined));
  assert.throws(() => selectImage(commit, `bijux-ui-candidate:${commit}`, image, id));
  assert.throws(() => selectImage(commit, undefined, 'ghcr.io/bijux/bijux-ui:latest', id));
  assert.throws(() => assertImageId(`sha256:${'d'.repeat(64)}`, id));
});

test('the actual OCI command executes only the inspected immutable image ID', async () => {
  await mkdir('artifacts/oci-command-controls', { recursive: true });
  const root = await realpath(await mkdtemp(resolve('artifacts/oci-command-controls/identity-'))); const bin = resolve(root, 'bin'); await mkdir(bin);
  await writeFile(resolve(bin, 'package.json'), '{"type":"commonjs"}');
  const revision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const manifest = JSON.parse(await readFile('packages/cli/package.json', 'utf8')) as { version: string };
  const log = resolve(root, 'runs.json');
  await writeFile(resolve(bin, 'docker'), `#!${process.execPath}
const fs=require('node:fs');const args=process.argv.slice(2);const image=process.env.BIJUX_EXPECTED_IMAGE_ID;
if(args[0]==='image'&&args[1]==='inspect'){
 const format=args[3];console.log(format==='{{.Id}}'?image:format==='{{.Config.User}}'?'node':process.env.BIJUX_EXPECTED_COMMIT);process.exit(0);
}
if(args[0]!=='run')process.exit(90);
const path=process.env.BIJUX_OCI_COMMAND_LOG;const calls=fs.existsSync(path)?JSON.parse(fs.readFileSync(path)):[];calls.push(args);fs.writeFileSync(path,JSON.stringify(calls));
if(!args.includes(image)){console.error('mutable image reference refused');process.exit(91);}
if(args.at(-1)==='--version'){console.log('bijux-ui '+process.env.BIJUX_OCI_COMMAND_VERSION);process.exit(0);}
const mount=args.find(item=>item.startsWith('type=bind,src='));const project=mount.split(',src=')[1].split(',dst=')[0];
if(args.includes('check')&&fs.readFileSync(project+'/docs/index.md','utf8').includes('Changed')){console.error('stale input');process.exit(1);}
`, { mode: 0o700 });
  const environment: NodeJS.ProcessEnv = { ...process.env, PATH: [bin, dirname(process.execPath), process.env.PATH ?? ''].join(delimiter),
    BIJUX_EXPECTED_COMMIT: revision, BIJUX_EXPECTED_IMAGE_ID: id, BIJUX_LOCAL_OCI_IMAGE: 'bijux-ui-candidate:' + revision,
    BIJUX_OCI_COMMAND_LOG: log, BIJUX_OCI_COMMAND_VERSION: manifest.version };
  delete environment.BIJUX_OCI_IMAGE;
  const original = await readFile('tooling/test-oci.ts', 'utf8');
  const counterexample = original.replace('  testedId, ...args,', '  image, ...args,').replace("'./oci-image-contract.ts'", JSON.stringify(pathToFileURL(resolve('tooling/oci-image-contract.ts')).href));
  assert.notEqual(counterexample, original); const old = resolve(root, 'mutable-image.ts'); await writeFile(old, counterexample);
  const refused = spawnSync(process.execPath, [old], { encoding: 'utf8', env: environment });
  assert.notEqual(refused.status, 0); assert.match(refused.stderr, /mutable image reference refused/);
  await writeFile(log, '[]'); const accepted = spawnSync(process.execPath, [resolve('tooling/test-oci.ts')], { encoding: 'utf8', env: environment });
  assert.equal(accepted.status, 0, accepted.stderr);
  const calls = JSON.parse(await readFile(log, 'utf8')) as string[][];
  assert.equal(calls.length, 4); assert.ok(calls.every(args => args.includes(id) && !args.includes(environment.BIJUX_LOCAL_OCI_IMAGE!)));
});
