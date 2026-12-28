/** Deliver one standalone consumer protocol beside tarballs in both contexts. */
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { chmod, copyFile, mkdir, mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises';
import { basename, dirname, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { npmEnvironment } from '../advisories/npm.ts';

const consumerImage = 'node:24-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8';
const digest = (data: Uint8Array): string => createHash('sha256').update(data).digest('hex');

export async function qualifyNode(project: string, args: string[] = []) {
  project = await realpath(project);
  const options: Record<string, string> = {};
  for (let index = 0; index < args.length; index += 2) {
    const key = args[index]; const value = args[index + 1];
    assert.ok(key && ['--image', '--local-image', '--image-id', '--source', '--output'].includes(key) && value && !options[key], 'unsupported package qualification argument');
    options[key] = value;
  }
  const environment = npmEnvironment(process.env);
  const gitEnvironment = Object.fromEntries(Object.entries(environment).filter(([key]) => !key.startsWith('GIT_')));
  const identity = spawnSync('git', ['-c', 'core.fsmonitor=false', 'rev-parse', 'HEAD'], { cwd: project, env: { ...gitEnvironment, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_NO_REPLACE_OBJECTS: '1' }, encoding: 'utf8', timeout: 30_000 });
  assert.equal(identity.status, 0); const checkout = identity.stdout.trim(); const source = options['--source'] ?? checkout;
  const status = spawnSync('git', ['-c', 'core.fsmonitor=false', 'status', '--porcelain', '--untracked-files=all'], { cwd: project, env: { ...gitEnvironment, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_NO_REPLACE_OBJECTS: '1' }, encoding: 'utf8', timeout: 30_000 });
  assert.equal(status.status, 0); const sourceClean = status.stdout.trim() === '';
  assert.match(source, /^[a-f0-9]{40}$/); assert.match(checkout, /^[a-f0-9]{40}$/);
  const { selectImage, assertImageId } = await import(pathToFileURL(resolve(project, 'tooling/oci-image-contract.ts')).href);
  const selection = selectImage(source, options['--local-image'], options['--image'], options['--image-id']);
  if (!selection.image) { assert.equal(source, checkout); if (options['--source']) assert.ok(sourceClean, 'an explicit workspace source requires a clean checkout'); }
  const artifacts = await realpath(resolve(project, 'artifacts')); await mkdir(resolve(artifacts, 'package-contract'), { recursive: true });
  let root: string;
  if (options['--output']) {
    root = resolve(await realpath(dirname(resolve(project, options['--output']))), basename(options['--output']));
    const path = relative(artifacts, root); assert.ok(path && !path.startsWith('..') && !path.startsWith('/'), 'qualification output must be owned artifacts'); await mkdir(root);
  } else root = await mkdtemp(resolve(artifacts, 'package-contract/consumer-'));
  const invoke = async (label: string, program: string, argv: string[], allowed = [0]) => {
    const result = spawnSync(program, argv, { cwd: project, env: program === 'docker' ? process.env : environment, encoding: 'utf8', timeout: 180_000, maxBuffer: 16 * 1024 * 1024 });
    await writeFile(resolve(root, label + '.stdout'), result.stdout ?? ''); await writeFile(resolve(root, label + '.stderr'), result.stderr ?? result.error?.message ?? '');
    await writeFile(resolve(root, label + '.status.json'), JSON.stringify({ arguments: argv, exit: result.status, signal: result.signal }) + '\n');
    assert.ok(!result.error && result.status !== null && allowed.includes(result.status), `${label} failed; inspect ${root}`);
    return result;
  };
  let imageId: string | undefined;
  if (selection.image) {
    if (selection.pull) await invoke('pull', 'docker', ['pull', '--platform', 'linux/amd64', selection.image]);
    const inspected = JSON.parse((await invoke('image', 'docker', ['image', 'inspect', selection.image])).stdout);
    assert.ok(Array.isArray(inspected) && inspected.length === 1); const image = inspected[0]; assertImageId(image.Id, options['--image-id']);
    assert.equal(image.Os, 'linux'); assert.equal(image.Architecture, 'amd64'); assert.equal(image.Config.User, 'node');
    assert.deepEqual(image.Config.Entrypoint, ['node', '/app/packages/cli/dist/index.js']);
    assert.equal(image.Config.Labels['org.opencontainers.image.source'], 'https://github.com/bijux/bijux-ui');
    assert.equal(image.Config.Labels['org.opencontainers.image.revision'], source); imageId = image.Id;
  } else await invoke('output-inventory', process.execPath, ['tooling/output-integrity.ts']);
  const packs = resolve(root, 'packs'); await mkdir(packs); if (imageId) await chmod(packs, 0o777);
  const packed: Record<string, { path: string; sha256: string }> = {};
  for (const kind of ['core', 'cli']) {
    const metadata = JSON.parse((await invoke('pack-' + kind, imageId ? 'docker' : 'npm', imageId
      ? ['run', '--rm', '--platform', 'linux/amd64', '--network', 'none', '--read-only', '--tmpfs', '/tmp:rw,noexec,nosuid,nodev', '-v', packs + ':/output', '--entrypoint', 'npm', imageId,
        'pack', '--workspace', './packages/' + kind, '--json', '--ignore-scripts', '--offline', '--cache', '/tmp/npm-cache', '--pack-destination', '/output']
      : ['pack', './packages/' + kind, '--json', '--ignore-scripts', '--cache', resolve(artifacts, 'npm-cache'), '--pack-destination', packs])).stdout);
    assert.ok(Array.isArray(metadata) && metadata.length === 1); const item = metadata[0];
    assert.equal(item.name, '@bijux/ui-' + kind); assert.match(item.filename, /^[a-z0-9][a-z0-9._-]*\.tgz$/);
    assert.ok(Array.isArray(item.files) && item.files.some((file: any) => file.path === 'LICENSE'));
    assert.ok(item.files.every((file: any) => typeof file.path === 'string' && !file.path.startsWith('src/') && file.path !== 'tsconfig.json'));
    if (!imageId && kind === 'core') assert.ok(item.files.some((file: any) => file.path === 'browser-bundles.json'));
    const path = resolve(packs, item.filename); packed[kind] = { path, sha256: digest(await readFile(path)) };
  }
  const { build } = createRequire(resolve(project, 'package.json'))('esbuild');
  const bundle = await build({ entryPoints: [fileURLToPath(new URL('./node-consumer.ts', import.meta.url))], bundle: true, packages: 'external', platform: 'node', format: 'esm', target: 'node24', write: false });
  assert.equal(bundle.outputFiles.length, 1); const script = bundle.outputFiles[0].contents as Uint8Array;
  const scriptPath = resolve(root, 'consumer.mjs'); await writeFile(scriptPath, script);
  const { caseNames } = await import(pathToFileURL(scriptPath).href);
  assert.ok(Array.isArray(caseNames) && caseNames.length === 17 && new Set(caseNames).size === 17);
  const contexts: Record<string, any> = {};
  const { runIsolated } = await import(pathToFileURL(resolve(project, 'tooling/isolated-process.ts')).href);
  for (const context of ['host', 'isolated']) {
    const directory = resolve(root, context); await mkdir(resolve(directory, 'packs'), { recursive: true });
    for (const kind of ['core', 'cli']) await copyFile(packed[kind]!.path, resolve(directory, 'packs', kind + '.tgz'));
    await writeFile(resolve(directory, 'package.json'), JSON.stringify({ private: true, type: 'module', name: context + '-packed-consumer' }));
    await writeFile(resolve(directory, 'consumer.mjs'), script); const started = Date.now();
    const user = process.getuid && process.getgid ? ['--user', `${process.getuid()}:${process.getgid()}`] : [];
    const cidfile = resolve(root, 'isolated-container.cid'); const owner = randomUUID();
    const result = await runIsolated(context === 'host' ? process.execPath : 'docker', context === 'host'
      ? [resolve(directory, 'consumer.mjs')]
      : ['run', '--rm', '--cidfile', cidfile, '--label', 'io.bijux.ui.qualification=' + owner, '--platform', 'linux/amd64', ...user,
        '--read-only', '--tmpfs', '/tmp:rw,noexec,nosuid,nodev', '-v', directory + ':/work', '-w', '/work', '--entrypoint', 'node', consumerImage, '/work/consumer.mjs'],
    context === 'host' ? directory : project, context === 'host' ? environment : process.env, 300_000, 16 * 1024 * 1024);
    await writeFile(resolve(directory, 'process.log'), result.log); await writeFile(resolve(directory, 'process-observation.json'), JSON.stringify({ ...result, log: undefined }, null, 2) + '\n');
    if (context === 'isolated') {
      let cid: string | undefined;
      try { cid = (await readFile(cidfile, 'utf8')).trim(); } catch (error: any) { if (error.code !== 'ENOENT') throw error; }
      if (cid) {
        assert.match(cid, /^[a-f0-9]{64}$/);
        const observed = spawnSync('docker', ['container', 'inspect', '--format', '{{json .Config.Labels}}', cid], { encoding: 'utf8', timeout: 30_000 });
        if (observed.status === 0) {
          assert.equal(JSON.parse(observed.stdout)['io.bijux.ui.qualification'], owner);
          const removed = spawnSync('docker', ['rm', '--force', cid], { encoding: 'utf8', timeout: 30_000 }); assert.equal(removed.status, 0, 'owned consumer container cleanup failed');
        } else assert.match(observed.stderr, /No such (?:container|object)/i, 'owned container state is unavailable');
      }
    }
    contexts[context] = { exit: result.exit, status: result.status, signal: result.signal, milliseconds: Date.now() - started, script_sha256: digest(await readFile(resolve(directory, 'consumer.mjs'))) };
    if (result.status === 'passed' && result.exit === 0) {
      const observed = JSON.parse(await readFile(resolve(directory, 'result.json'), 'utf8'));
      assert.equal(observed.schema, 1); assert.deepEqual(observed.cases.map((row: any) => row.id), caseNames);
      assert.ok(observed.cases.every((row: any) => row.status === 'passed')); assert.equal(contexts[context].script_sha256, digest(script));
      contexts[context].observation = observed;
    }
    if (result.status === 'interrupted') break;
  }
  const receipt = { schema: 1, checkout, source_clean: sourceClean, selected_source: selection.image || sourceClean ? source : null, image: selection.image ?? null, image_id: imageId ?? null,
    script_sha256: digest(script), packed, contexts, validation: Object.keys(contexts).length === 2 && Object.values(contexts).every(item => item.exit === 0 && item.observation) ? 'passed' : 'failed',
    scope: 'same standalone typed consumer protocol; fresh locks and complete audits; observed elapsed values are not performance guarantees' };
  await writeFile(resolve(root, 'receipt.json'), JSON.stringify(receipt, null, 2) + '\n');
  assert.equal(receipt.validation, 'passed', `package consumers did not both pass; inspect ${root}`);
  assert.deepEqual(contexts.host.observation.cases, contexts.isolated.observation.cases);
  return { path: root, ...receipt };
}
