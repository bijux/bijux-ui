import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, unlink, writeFile } from 'node:fs/promises';
import { delimiter, resolve } from 'node:path';
import test from 'node:test';
import { audit, auditResult } from '../tooling/advisories/locks.ts';
const clear = { auditReportVersion: 2, vulnerabilities: {}, metadata: { dependencies: { total: 1 }, vulnerabilities: { info: 0, low: 0, moderate: 0, high: 0, critical: 0, total: 0 } } };
test('complete npm audit binds matching totals and process exit', () => {
  assert.equal(auditResult(clear, 0).disposition, 'eligible');
  const held = structuredClone(clear); held.metadata.vulnerabilities.high = 1; held.metadata.vulnerabilities.total = 1;
  assert.equal(auditResult(held, 1).disposition, 'held');
  for (const [value, status] of [[clear, 1], [held, 0], [{}, 0], [{ ...clear, error: {} }, 0], [clear, null], [clear, 2]] as const) assert.throws(() => auditResult(value, status));
});

test('maintained audit entrypoint includes development dependencies despite ambient production filters', async () => {
  const parent = resolve('artifacts/advisory-controls'); await mkdir(parent, { recursive: true });
  const directory = await mkdtemp(resolve(parent, 'omission-')); const bin = resolve(directory, 'bin'); const project = resolve(directory, 'project');
  await mkdir(bin); await mkdir(project); await writeFile(resolve(bin, 'package.json'), '{"type":"commonjs"}');
  await writeFile(resolve(project, 'package-lock.json'), JSON.stringify({ lockfileVersion: 3, packages: { '': { name: 'fixture' }, 'node_modules/dev-fixture': { version: '1', dev: true } } }));
  const stub = `#!${process.execPath}\nconst args=process.argv.slice(2);const included=args.includes('--include=dev');const filtered=process.env.NODE_ENV==='production'||process.env.NPM_CONFIG_OMIT==='dev';const counts={info:0,low:0,moderate:0,high:included||!filtered?1:0,critical:0,total:included||!filtered?1:0};console.log(JSON.stringify({auditReportVersion:2,vulnerabilities:{},metadata:{dependencies:{total:1},vulnerabilities:counts},fixture_filter_environment:{NODE_ENV:process.env.NODE_ENV??null,NPM_CONFIG_OMIT:process.env.NPM_CONFIG_OMIT??null,NPM_CONFIG_WORKSPACE:process.env.NPM_CONFIG_WORKSPACE??null}}));process.exitCode=counts.total?1:0;`;
  await writeFile(resolve(bin, 'npm'), stub, { mode: 0o700 });
  const previous = { PATH: process.env.PATH, NODE_ENV: process.env.NODE_ENV, NPM_CONFIG_OMIT: process.env.NPM_CONFIG_OMIT, NPM_CONFIG_WORKSPACE: process.env.NPM_CONFIG_WORKSPACE };
  try {
    process.env.PATH = bin + delimiter + previous.PATH; process.env.NODE_ENV = 'production'; process.env.NPM_CONFIG_OMIT = 'dev'; process.env.NPM_CONFIG_WORKSPACE = 'hidden';
    const result = await audit(project, resolve(directory, 'result'), 'a'.repeat(40));
    assert.equal(result.disposition, 'held', 'a vulnerable development dependency cannot disappear into an eligible report');
    const invocation = JSON.parse(await readFile(resolve(directory, 'result/invocation.json'), 'utf8'));
    for (const kind of ['prod', 'dev', 'optional', 'peer']) assert.ok(invocation.arguments.includes('--include=' + kind));
    assert.ok(invocation.arguments.includes('--workspaces=false'));
    assert.ok(invocation.arguments.includes('--registry=https://registry.npmjs.org'));
    const raw = JSON.parse(await readFile(resolve(directory, 'result/report.json'), 'utf8'));
    assert.deepEqual(raw.fixture_filter_environment, { NODE_ENV: null, NPM_CONFIG_OMIT: null, NPM_CONFIG_WORKSPACE: null });
    for (const name of ['user.npmrc', 'global.npmrc']) assert.equal(await readFile(resolve(directory, 'result', name), 'utf8'), '');
    const lock = JSON.parse(await readFile(resolve(project, 'package-lock.json'), 'utf8'));
    lock.packages[''].workspaces = ['packages/*']; await writeFile(resolve(project, 'package-lock.json'), JSON.stringify(lock));
    await audit(project, resolve(directory, 'workspace-result'), 'a'.repeat(40));
    const workspace = JSON.parse(await readFile(resolve(directory, 'workspace-result/invocation.json'), 'utf8'));
    assert.ok(workspace.arguments.includes('--workspaces=true')); assert.ok(workspace.arguments.includes('--include-workspace-root'));
    await writeFile(resolve(project, '.npmrc'), 'omit=dev\n');
    await assert.rejects(audit(project, resolve(directory, 'config-refusal'), 'a'.repeat(40)), /project configuration/);
    await unlink(resolve(project, '.npmrc')); await writeFile(resolve(project, 'npm-shrinkwrap.json'), '{}');
    await assert.rejects(audit(project, resolve(directory, 'shrinkwrap-refusal'), 'a'.repeat(40)), /alternate lock/);
  } finally {
    for (const [name, value] of Object.entries(previous)) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
  }
});
