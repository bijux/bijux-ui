import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFile, copyFile, mkdir, mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { build } from 'esbuild';

const root = resolve('.');
const artifacts = resolve(root, 'artifacts/package-contract');
await mkdir(artifacts, { recursive: true });
const fixture = await realpath(await mkdtemp(resolve(artifacts, 'consumer-')));
const packs = resolve(fixture, 'packs');
await mkdir(packs);
const pack = (workspace: string): string => {
  const result: unknown = JSON.parse(execFileSync('npm', ['pack', workspace, '--json', '--pack-destination', packs], { cwd: root, encoding: 'utf8' }));
  assert.ok(Array.isArray(result) && result.length === 1);
  const item: unknown = result[0];
  assert.ok(typeof item === 'object' && item !== null && 'filename' in item && typeof item.filename === 'string');
  assert.ok('files' in item && Array.isArray(item.files));
  assert.ok(item.files.some((file: unknown) => typeof file === 'object' && file !== null
    && 'path' in file && file.path === 'LICENSE'), 'each packed distribution retains its license notice');
  if (workspace === './packages/core') assert.ok(item.files.some((file: unknown) => typeof file === 'object'
    && file !== null && 'path' in file && file.path === 'browser-bundles.json'), 'core package retains its runtime browser bundle contract');
  assert.ok(item.files.every((file: unknown) => typeof file === 'object' && file !== null && 'path' in file
    && typeof file.path === 'string' && !file.path.startsWith('src/') && file.path !== 'tsconfig.json'));
  return resolve(packs, item.filename);
};
const core = pack('./packages/core');
const cli = pack('./packages/cli');
await writeFile(resolve(fixture, 'package.json'), '{"private":true,"type":"module"}\n');
execFileSync('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund', core, cli], { cwd: fixture, stdio: 'inherit' });
const tree = execFileSync('npm', ['ls', '--all', '--json'], { cwd: fixture, encoding: 'utf8' });
await writeFile(resolve(fixture, 'resolved-tree.json'), tree);
const audit = spawnSync('npm', ['audit', '--omit=dev', '--json'], { cwd: fixture, encoding: 'utf8' });
await writeFile(resolve(fixture, 'audit.json'), audit.stdout ?? '');
await writeFile(resolve(fixture, 'audit.stderr'), audit.stderr || audit.error?.message || '');
await writeFile(resolve(fixture, 'audit-exit-code.txt'), `${audit.status ?? 'unavailable'}\n`);
assert.equal(audit.status, 0, 'consumer dependency audit must succeed');
execFileSync('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: fixture, stdio: 'inherit' });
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
await writeFile(resolve(fixture, 'docs/index.md'), '# Packaged site\n');
execFileSync(executable, ['check', '--project', fixture, '--site', 'artifacts/site'], { cwd: fixture, stdio: 'inherit' });
await appendFile(resolve(installed, 'dist/content/front-matter.js'), '\n// Consumer contract mutation\n');
const changedRenderer = spawnSync(executable, ['check', '--project', fixture, '--site', 'artifacts/site'], { cwd: fixture, encoding: 'utf8' });
assert.notEqual(changedRenderer.status, null);
assert.notEqual(changedRenderer.status, 0);
assert.match(changedRenderer.stderr, /stale|modified/);

await build({ entryPoints: ['packages/core/src/browser/diagrams.ts'], bundle: true, platform: 'browser', format: 'esm', target: 'es2022', write: false, logLevel: 'silent' });
await build({ entryPoints: ['packages/core/src/browser/search.ts'], bundle: true, platform: 'browser', format: 'esm', target: 'es2022', write: false, logLevel: 'silent' });
await build({ entryPoints: ['packages/core/src/browser/code-copy.ts'], bundle: true, platform: 'browser', format: 'esm', target: 'es2022', write: false, logLevel: 'silent' });
await assert.rejects(build({ stdin: { contents: "import 'node:fs';", resolveDir: root }, bundle: true, platform: 'browser', write: false, logLevel: 'silent' }), /Could not resolve "node:fs"/);

// Mount only the packed consumer, so Node cannot resolve a parent checkout's modules.
const isolated = resolve(fixture, 'isolated');
await mkdir(resolve(isolated, 'packs'), { recursive: true });
await copyFile(core, resolve(isolated, 'packs/core.tgz'));
await copyFile(cli, resolve(isolated, 'packs/cli.tgz'));
await writeFile(resolve(isolated, 'package.json'), '{"private":true,"type":"module"}\n');
const script = [
  'set -eu',
  'test ! -e /node_modules',
  'test -z "${NODE_PATH:-}"',
  'node --version > node-version.txt',
  'npm --version > npm-version.txt',
  'npm install --ignore-scripts --no-audit --no-fund ./packs/core.tgz ./packs/cli.tgz',
  'npm ls --all --json > resolved-tree.json',
  'set +e',
  'npm audit --omit=dev --json > audit.json',
  'audit_status=$?',
  'set -e',
  'printf "%s\\n" "$audit_status" > audit-exit-code.txt',
  'test "$audit_status" -eq 0',
  'npm ci --ignore-scripts --no-audit --no-fund',
  `node --input-type=module -e 'import { renderMarkdown } from "@bijux/ui-core"; if (!renderMarkdown("# Fixture").includes("Fixture")) process.exit(1)'`,
  'mkdir docs',
  'printf "# Fixture\\n" > docs/index.md',
  'node_modules/.bin/bijux-ui build --project /work --output artifacts/site',
  'node_modules/.bin/bijux-ui check --project /work --site artifacts/site',
].join('\n');
const user = process.getuid && process.getgid ? ['--user', `${process.getuid()}:${process.getgid()}`] : [];
const container = spawnSync('docker', [
  'run', '--rm', ...user, '-v', `${isolated}:/work`, '-w', '/work', '-e', 'HOME=/work', '--entrypoint', 'sh',
  'node:24-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8', '-c', script,
], { encoding: 'utf8', timeout: 300_000 });
await writeFile(resolve(isolated, 'container.stdout'), container.stdout ?? '');
await writeFile(resolve(isolated, 'container.stderr'), container.stderr ?? '');
await writeFile(resolve(isolated, 'container-exit-code.txt'), `${container.status ?? 'unavailable'}\n`);
assert.equal(container.status, 0, `isolated package qualification failed: ${container.error?.message ?? container.stderr}`);
const isolatedAudit: unknown = JSON.parse(await readFile(resolve(isolated, 'audit.json'), 'utf8'));
assert.ok(typeof isolatedAudit === 'object' && isolatedAudit !== null && 'metadata' in isolatedAudit);
assert.ok(typeof isolatedAudit.metadata === 'object' && isolatedAudit.metadata !== null && 'vulnerabilities' in isolatedAudit.metadata);
assert.ok(typeof isolatedAudit.metadata.vulnerabilities === 'object' && isolatedAudit.metadata.vulnerabilities !== null && 'total' in isolatedAudit.metadata.vulnerabilities);
assert.equal(isolatedAudit.metadata.vulnerabilities.total, 0, 'isolated consumer must have no reported vulnerabilities');
assert.ok(await readFile(resolve(isolated, 'package-lock.json'), 'utf8'));
process.stdout.write('Packed core and CLI work in an isolated consumer; the browser graph excludes Node built-ins.\n');
