import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { build } from 'esbuild';

const root = resolve('.');
const artifacts = resolve(root, 'artifacts/package-contract');
await mkdir(artifacts, { recursive: true });
const fixture = await mkdtemp(resolve(artifacts, 'consumer-'));
const packs = resolve(fixture, 'packs');
await mkdir(packs);
const pack = (workspace: string): string => {
  const result: unknown = JSON.parse(execFileSync('npm', ['pack', workspace, '--json', '--pack-destination', packs], { cwd: root, encoding: 'utf8' }));
  assert.ok(Array.isArray(result) && result.length === 1);
  const item: unknown = result[0];
  assert.ok(typeof item === 'object' && item !== null && 'filename' in item && typeof item.filename === 'string');
  assert.ok('files' in item && Array.isArray(item.files));
  assert.ok(item.files.every((file: unknown) => typeof file === 'object' && file !== null && 'path' in file
    && typeof file.path === 'string' && !file.path.startsWith('src/') && file.path !== 'tsconfig.json'));
  return resolve(packs, item.filename);
};
const core = pack('./packages/core');
const cli = pack('./packages/cli');
await writeFile(resolve(fixture, 'package.json'), '{"private":true,"type":"module"}\n');
execFileSync('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund', '--package-lock=false', core, cli], { cwd: fixture, stdio: 'inherit' });
const installed = await realpath(resolve(fixture, 'node_modules/@bijux/ui-core'));
assert.ok(installed.startsWith(`${fixture}/node_modules/`), 'consumer must use the packed package, not the workspace');
const api = execFileSync(process.execPath, ['--input-type=module', '-e', "import { renderMarkdown } from '@bijux/ui-core'; process.stdout.write(renderMarkdown('# Packaged'));"], { cwd: fixture, encoding: 'utf8' });
assert.match(api, /<h1 id="packaged">Packaged<\/h1>/);
await mkdir(resolve(fixture, 'docs'));
await writeFile(resolve(fixture, 'docs/index.md'), '# Packaged site\n');
const executable = resolve(fixture, 'node_modules/.bin/bijux-ui');
execFileSync(executable, ['build', '--project', fixture, '--output', 'artifacts/site'], { cwd: fixture, stdio: 'inherit' });
execFileSync(executable, ['check', '--project', fixture, '--site', 'artifacts/site'], { cwd: fixture, stdio: 'inherit' });
assert.match(await readFile(resolve(fixture, 'artifacts/site/index.html'), 'utf8'), /Packaged site/);
await writeFile(resolve(fixture, 'docs/index.md'), '# Changed\n');
const stale = spawnSync(executable, ['check', '--project', fixture, '--site', 'artifacts/site'], { cwd: fixture, encoding: 'utf8' });
assert.notEqual(stale.status, null);
assert.notEqual(stale.status, 0);
assert.match(stale.stderr, /stale|modified/);

await build({ entryPoints: ['packages/core/src/browser/diagrams.ts'], bundle: true, platform: 'browser', format: 'esm', target: 'es2022', write: false, logLevel: 'silent' });
await assert.rejects(build({ stdin: { contents: "import 'node:fs';", resolveDir: root }, bundle: true, platform: 'browser', write: false, logLevel: 'silent' }), /Could not resolve "node:fs"/);
process.stdout.write('Packed core and CLI work in an isolated consumer; the browser graph excludes Node built-ins.\n');
