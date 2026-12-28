/** The same typed protocol runs beside installed tarballs on host and in isolation. */
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { appendFile, lstat, mkdir, readFile, realpath, unlink, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { auditResult, dependencyOptions, npmEnvironment } from '../advisories/npm.ts';
import { inspectLock } from '../engines/inventory.ts';

export const caseNames = ['api', ...['root', 'nested'].flatMap(name => [name + '.build', name + '.check', name + '.preview',
  name + '.resources', name + '.stale-input', name + '.input-restored', name + '.changed-renderer', name + '.renderer-restored'])];

async function main(): Promise<void> {
  const root = await realpath(process.cwd());
  assert.match(process.version, /^v24\./, 'packed consumer requires the supported Node 24 runtime');
  for (let parent = dirname(root);; parent = dirname(parent)) {
    try { await lstat(resolve(parent, 'node_modules')); throw new Error('consumer has an ambient parent dependency tree'); }
    catch (error: unknown) { if (!(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT')) throw error; }
    if (dirname(parent) === parent) break;
  }
  assert.ok(!process.env.NODE_PATH && !process.env.NODE_OPTIONS, 'consumer cannot use module resolution overrides');
  const environment = npmEnvironment(process.env);
  const artifacts = resolve(root, 'artifacts'); await mkdir(artifacts);
  const user = resolve(artifacts, 'user.npmrc'); const global = resolve(artifacts, 'global.npmrc');
  await writeFile(user, ''); await writeFile(global, '');
  const options = dependencyOptions(user, global, resolve(artifacts, 'npm-cache'));
  const command = async (label: string, program: string, args: string[], allowed = [0]) => {
    const result = spawnSync(program, args, { cwd: root, env: environment, encoding: 'utf8', timeout: 180_000, maxBuffer: 16 * 1024 * 1024 });
    await writeFile(resolve(artifacts, label + '.stdout'), result.stdout ?? ''); await writeFile(resolve(artifacts, label + '.stderr'), result.stderr ?? result.error?.message ?? '');
    await writeFile(resolve(artifacts, label + '.status.json'), JSON.stringify({ arguments: args, exit: result.status, signal: result.signal }) + '\n');
    assert.ok(!result.error && result.status !== null && allowed.includes(result.status), `${label} did not complete successfully`);
    return result;
  };
  const node = process.version; const npm = (await command('npm-version', 'npm', ['--version', ...options])).stdout.trim();
  const manifest = JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8')); assert.equal(manifest.overrides, undefined);
  await command('install', 'npm', ['install', ...options, '--no-audit', '--no-fund', './packs/core.tgz', './packs/cli.tgz']);
  const tree = await command('resolved-tree', 'npm', ['ls', '--all', '--json', ...options]);
  const lock = JSON.parse(await readFile(resolve(root, 'package-lock.json'), 'utf8')); inspectLock(lock);
  assert.ok(Object.values(lock.packages).every((entry: unknown) => !entry || typeof entry !== 'object' || !('link' in entry) || entry.link !== true), 'consumer cannot use workspace links');
  assert.equal(JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8')).overrides, undefined);
  const audited = await command('audit', 'npm', ['audit', '--package-lock-only', '--json', ...options], [0, 1]);
  const audit = auditResult(JSON.parse(audited.stdout), audited.status);
  assert.equal(audit.disposition, 'eligible', 'consumer dependencies have unresolved advisories');
  await command('lock-replay', 'npm', ['ci', ...options, '--no-audit', '--no-fund']);
  const installed = await realpath(resolve(root, 'node_modules/@bijux/ui-core'));
  assert.ok(installed.startsWith(resolve(root, 'node_modules') + '/'), 'consumer must use the installed tarball');
  const packageName = '@bijux/ui-core';
  assert.ok(fileURLToPath(import.meta.resolve(packageName)).startsWith(installed + '/'), 'API resolves outside the consumer');
  const api = await import(packageName); assert.match(api.renderMarkdown('# Packaged'), /<h1 id="packaged">Packaged<\/h1>/);
  const cases: { id: string; status: 'passed' }[] = [{ id: 'api', status: 'passed' }];
  const executable = resolve(root, 'node_modules/.bin/bijux-ui');
  for (const [name, base] of [['root', '/'], ['nested', '/preview/']] as const) {
    const project = resolve(root, 'projects', name!); await mkdir(resolve(project, 'docs'), { recursive: true });
    await writeFile(resolve(project, 'package.json'), JSON.stringify({ private: true, bijux: { docs: { title: 'Packaged site', base_path: base,
      redirects: [{ from: 'old.md', to: 'guide.md' }] } } }));
    const content = '# Packaged site\n\n[Guide](guide.md)\n\n```js\nconst value = 1;\n```\n\n```mermaid\nflowchart LR\n  Start --> Guide\n```\n';
    await writeFile(resolve(project, 'docs/index.md'), content); await writeFile(resolve(project, 'docs/guide.md'), '# Guide\n\nA packaged consumer guide.\n');
    await command(name + '-build', executable, ['build', '--project', project, '--output', 'artifacts/site']); cases.push({ id: name + '.build', status: 'passed' });
    const check = () => command(name + '-check', executable, ['check', '--project', project, '--site', 'artifacts/site']);
    await check(); cases.push({ id: name + '.check', status: 'passed' });
    const server = spawn(executable, ['preview', '--project', project, '--site', 'artifacts/site', '--port', '0'], { cwd: root, env: environment, stdio: ['ignore', 'pipe', 'pipe'] });
    const closed = new Promise<void>(done => server.once('close', () => done())); let stdout = ''; let stderr = '';
    server.stdout.on('data', chunk => { stdout += String(chunk); }); server.stderr.on('data', chunk => { stderr += String(chunk); });
    try {
      const url = await new Promise<string>((done, fail) => {
        const timer = setTimeout(() => fail(new Error('preview did not bind')), 10_000);
        server.once('error', error => { clearTimeout(timer); fail(error); });
        server.once('exit', () => { clearTimeout(timer); fail(new Error('preview exited before observation')); });
        server.stdout.on('data', () => { const match = /Preview (http:\/\/127\.0\.0\.1:[0-9]+\/[^\s]*)/.exec(stdout); if (match) { clearTimeout(timer); done(match[1]!); } });
      });
      assert.equal(new URL(url).pathname, base);
      const response = await fetch(url, { signal: AbortSignal.timeout(5_000) }); assert.equal(response.status, 200); assert.match(await response.text(), /Packaged site/);
      cases.push({ id: name + '.preview', status: 'passed' });
    } finally {
      server.kill('SIGTERM'); await Promise.race([closed, new Promise(done => setTimeout(done, 2_000))]);
      if (server.exitCode === null && server.signalCode === null) server.kill('SIGKILL'); await closed;
      await writeFile(resolve(artifacts, name + '-preview.stdout'), stdout); await writeFile(resolve(artifacts, name + '-preview.stderr'), stderr);
    }
    const site = resolve(project, 'artifacts/site'); const html = await readFile(resolve(site, 'index.html'), 'utf8');
    const scripts = [...html.matchAll(/<script\b[^>]*src="([^"]+)"/g)].map(match => match[1]!);
    assert.ok(scripts.length >= 2 && scripts.every(path => /^[a-z0-9-]+\.js$/.test(path)), 'bundled browser resources are not local canonical files');
    for (const file of scripts) assert.ok((await readFile(resolve(site, file))).length > 0);
    const redirect = await readFile(resolve(site, 'old/index.html'), 'utf8');
    assert.match(redirect, /<script src="[^\"]+"><\/script>/); assert.ok(!redirect.includes('type="module"'), 'redirect must remain synchronous');
    const missing = resolve(site, scripts[0]!); const bytes = await readFile(missing); await unlink(missing);
    try { await command(name + '-missing-resource', executable, ['check', '--project', project, '--site', 'artifacts/site'], [1]); }
    finally { await writeFile(missing, bytes); }
    await check(); cases.push({ id: name + '.resources', status: 'passed' });
    await appendFile(resolve(project, 'docs/index.md'), '\nChanged after build.\n');
    const stale = await command(name + '-stale', executable, ['check', '--project', project, '--site', 'artifacts/site'], [1]); assert.match(stale.stderr, /stale|modified/); cases.push({ id: name + '.stale-input', status: 'passed' });
    await writeFile(resolve(project, 'docs/index.md'), content); await check(); cases.push({ id: name + '.input-restored', status: 'passed' });
    const module = resolve(installed, 'dist/content/front-matter.js'); const original = await readFile(module);
    try { await appendFile(module, '\n// Consumer fingerprint control\n'); const changed = await command(name + '-changed-renderer', executable, ['check', '--project', project, '--site', 'artifacts/site'], [1]); assert.match(changed.stderr, /stale|modified/); cases.push({ id: name + '.changed-renderer', status: 'passed' }); }
    finally { await writeFile(module, original); }
    await check(); cases.push({ id: name + '.renderer-restored', status: 'passed' });
  }
  assert.deepEqual(cases.map(item => item.id), caseNames);
  await writeFile(resolve(root, 'result.json'), JSON.stringify({ schema: 1, cases, node, npm, platform: process.platform, arch: process.arch, installed, audit, dependencies: JSON.parse(tree.stdout) }, null, 2) + '\n');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) main().catch(error => { process.stderr.write(`${error.message}\n`); process.exitCode = 1; });
