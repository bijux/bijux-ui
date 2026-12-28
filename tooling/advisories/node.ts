/** Read-only continuing coverage for Node source, packaged graphs and both images. */
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { collect as actions } from './actions.ts';
import { audit } from './locks.ts';
import { regular, requireValue, scan, sha256 } from './grype.ts';
import { browserInventory, eligible, requiredScopes } from './node-contract.ts';
import { qualifyNode } from '../packaging/qualify-node.ts';
import { inspectLock } from '../engines/inventory.ts';

const root = fileURLToPath(new URL('../..', import.meta.url));
function docker(args: string[]): any { return JSON.parse(execFileSync('docker', args, { timeout: 180_000, maxBuffer: 16 * 1024 * 1024 }).toString()); }
function imageIdentity(image: string, source: string, role: 'build' | 'runtime'): any {
  requireValue(/^sha256:[a-f0-9]{64}$/.test(image), 'advisory image must be an immutable local ID');
  const items = docker(['image', 'inspect', image]); const value = items?.[0];
  requireValue(items.length === 1 && value.Id === image && value.Os === 'linux' && value.Architecture === 'amd64'
    && value.Config.Labels?.['org.opencontainers.image.source'] === 'https://github.com/bijux/bijux-ui'
    && value.Config.Labels?.['org.opencontainers.image.revision'] === source && value.Config.Labels?.['io.bijux.ui.role'] === role, 'advisory image source or platform differs');
  return value;
}
function checkout(source: string): void {
  const environment = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
  const git = (...args: string[]) => execFileSync('git', ['-c', 'core.fsmonitor=false', ...args], { cwd: root, encoding: 'utf8',
    env: { ...environment, GIT_OPTIONAL_LOCKS: '0', GIT_NO_REPLACE_OBJECTS: '1', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' }, timeout: 30_000 });
  requireValue(/^[a-f0-9]{40}$/.test(source) && git('rev-parse', '--show-toplevel').trim() === resolve(root)
    && git('rev-parse', 'HEAD').trim() === source && git('status', '--porcelain', '--untracked-files=all').trim() === '', 'advisory source must be the exact clean checkout');
}

export async function collect(executable: string, build: string, image: string, source: string, output: string): Promise<any> {
  checkout(source); imageIdentity(build, source, 'build'); imageIdentity(image, source, 'runtime');
  output = resolve(output); requireValue(output.startsWith(resolve(root, 'artifacts') + '/'), 'Node advisory output is outside owned artifacts');
  await mkdir(output, { recursive: false }); const scopes: Record<string, any> = {}; const errors: Record<string, string> = {};
  const capture = async (name: string, run: () => Promise<any>) => { try { const result = await run(); scopes[name] = { ...result, source, observed_at: result.observed_at ?? result.scanned_at ?? new Date().toISOString() }; } catch (error: any) { errors[name] = error.message; } };
  await capture('workspace-lock', () => audit(resolve(root, 'v2'), resolve(output, 'workspace-lock'), source));
  await capture('packed-consumers', async () => {
    const result = await qualifyNode(resolve(root, 'v2'), ['--local-image', 'bijux-ui-candidate:' + source, '--image-id', image, '--source', source, '--output', resolve(output, 'packed-consumers')]);
    requireValue(result.validation === 'passed' && result.image_id === image && result.selected_source === source, 'packed qualification differs');
    return { source, image_id: image, receipt: result.path + '/receipt.json', receipt_sha256: sha256(await readFile(resolve(result.path, 'receipt.json'))),
      packs: result.packed, contexts: Object.fromEntries(Object.entries(result.contexts).map(([key, value]: [string, any]) => [key, { node: value.observation.node, npm: value.observation.npm,
        audit: value.observation.audit, cases: value.observation.cases, milliseconds: value.milliseconds }])), disposition: 'eligible' };
  });
  await capture('browser-bundles', async () => {
    const script = `const fs=require('node:fs');const crypto=require('node:crypto');const lock=JSON.parse(fs.readFileSync('/app/package-lock.json'));const bundles={};for(const kind of ['diagram','search','redirect','codeCopy'])bundles[kind]=JSON.parse(fs.readFileSync('/app/artifacts/browser-bundles/'+kind+'.json'));console.log(JSON.stringify({lock,bundles}));`;
    const observed = docker(['run', '--rm', '--network', 'none', '--read-only', '--user', 'node', '--entrypoint', 'node', build, '-e', script]);
    requireValue(Object.values(observed.bundles).every((item: any) => typeof item?.file === 'string' && /^[a-z0-9-]+\.js$/.test(item.file)), 'browser filenames are invalid');
    const runtime = docker(['run', '--rm', '--network', 'none', '--read-only', '--entrypoint', 'node', image, '-e', `const fs=require('node:fs'),crypto=require('node:crypto');const names=JSON.parse(process.argv[1]);console.log(JSON.stringify(Object.fromEntries(names.map(name=>[name,crypto.createHash('sha256').update(fs.readFileSync('/app/packages/core/dist/browser/'+name)).digest('hex')]))));`, JSON.stringify(Object.values(observed.bundles).map((value: any) => value.file))]);
    inspectLock(observed.lock); await writeFile(resolve(output, 'browser-inputs.json'), JSON.stringify({ ...observed, runtime }, null, 2) + '\n');
    requireValue(scopes['workspace-lock'], 'browser dependency lock audit is unavailable');
    requireValue(sha256(JSON.stringify(observed.lock)) === sha256(JSON.stringify(JSON.parse(await readFile(resolve(root, 'v2/package-lock.json'), 'utf8')))), 'build image uses a different lock');
    return { ...browserInventory({ ...observed, runtime }), disposition: scopes['workspace-lock'].disposition, inventory_sha256: sha256(await readFile(resolve(output, 'browser-inputs.json'))) };
  });
  await capture('build-image', () => scan(executable, 'docker:' + build, resolve(output, 'build-image'), source));
  await capture('runtime-image', () => scan(executable, 'docker:' + image, resolve(output, 'runtime-image'), source));
  await capture('actions', () => actions('node', resolve(output, 'actions'), source));
  const catalogueBytes = await readFile(new URL('./node-releases.json', import.meta.url)); const catalogue = JSON.parse(catalogueBytes.toString());
  const retained: Record<string, any> = {};
  requireValue(catalogue.schema === 1 && Array.isArray(catalogue.releases) && catalogue.releases.length > 0, 'retained Node image inventory is unavailable');
  for (const item of catalogue.releases) {
    try {
      requireValue(/^ghcr\.io\/bijux\/bijux-ui@sha256:[a-f0-9]{64}$/.test(item.image) && /^[a-f0-9]{40}$/.test(item.source)
        && Number.isSafeInteger(item.run) && item.run > 0 && item.attempt === 1 && !retained[item.image], 'retained Node image identity is invalid');
      retained[item.image] = await scan(executable, 'registry:' + item.image, resolve(output, 'retained', item.image.split(':').at(-1)), item.source);
    } catch (error: any) { errors['retained:' + item.image] = error.message; }
  }
  checkout(source); imageIdentity(build, source, 'build'); imageIdentity(image, source, 'runtime');
  const report = { schema: 1, line: 'node', source, image_id: image, build_image_id: build, catalogue_sha256: sha256(catalogueBytes), observed_at: new Date().toISOString(),
    required_scopes: requiredScopes, scopes, retained_releases: retained, errors,
    coverage: Object.keys(errors).length === 0 && requiredScopes.every(name => scopes[name]) ? 'complete' : 'unavailable',
    disposition: Object.keys(errors).length === 0 && requiredScopes.every(name => scopes[name]?.disposition === 'eligible')
      && Object.values(retained).every(item => item.disposition === 'eligible') ? 'eligible' : 'held',
    limit: 'current complete audit and scanner snapshots; no automatic exemption, authenticity or continuing absence claim; observed package timings are not performance guarantees' };
  await writeFile(resolve(output, 'receipt.json'), JSON.stringify(report, null, 2) + '\n'); return report;
}
export async function admit(path: string, expected: string, source: string, image: string, now = Date.now()): Promise<void> {
  requireValue(/^[a-f0-9]{64}$/.test(expected), 'original Node advisory receipt hash is unavailable');
  await regular(path); const bytes = await readFile(path); requireValue(sha256(bytes) === expected, 'Node advisory receipt changed');
  const catalogueBytes = await readFile(new URL('./node-releases.json', import.meta.url)); const catalogue = JSON.parse(catalogueBytes.toString());
  const value = JSON.parse(bytes.toString());
  requireValue(value.catalogue_sha256 === sha256(catalogueBytes), 'Node retained-image catalogue differs');
  eligible(value, source, image, now, catalogue.releases.map((item: any) => item.image));
  for (const item of catalogue.releases) requireValue(value.retained_releases[item.image].source === item.source, 'retained image source differs');
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [command, ...args] = process.argv.slice(2);
  const work = command === 'collect' && args.length === 5 ? collect(args[0]!, args[1]!, args[2]!, args[3]!, args[4]!)
    : command === 'admit' && args.length === 4 ? admit(args[0]!, args[1]!, args[2]!, args[3]!) : Promise.reject(new Error('usage: node.ts collect scanner build-ID runtime-ID source output | admit receipt sha256 source runtime-ID'));
  work.catch(error => { process.stderr.write(`${error.message}\n`); process.exitCode = 1; });
}
