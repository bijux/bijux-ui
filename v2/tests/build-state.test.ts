import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readFile, readdir, readlink, realpath, rename, symlink, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { test } from 'node:test';

const attemptPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

async function fixture(): Promise<string> {
  const parent = resolve('artifacts/build-state-controls');
  await mkdir(parent, { recursive: true });
  const project = await realpath(await mkdtemp(resolve(parent, 'consumer-')));
  await mkdir(resolve(project, 'docs'));
  await writeFile(resolve(project, 'docs/index.md'), '# State control\n');
  return project;
}

function cli(command: 'build' | 'check', project: string, output: string) {
  return spawnSync(process.execPath, ['packages/cli/dist/index.js', command, '--project', project,
    command === 'build' ? '--output' : '--site', output], { encoding: 'utf8' });
}

async function snapshot(root: string): Promise<Record<string, unknown>> {
  const result: Record<string, unknown> = {};
  const visit = async (path: string): Promise<void> => {
    const file = resolve(root, path);
    const info = await lstat(file, { bigint: true });
    result[path || '.'] = { mode: String(info.mode), size: String(info.size), modified: String(info.mtimeNs), inode: String(info.ino),
      body: info.isFile() ? createHash('sha256').update(await readFile(file)).digest('hex')
        : info.isSymbolicLink() ? await readlink(file) : null };
    if (info.isDirectory()) for (const name of (await readdir(file)).sort()) await visit(path ? `${path}/${name}` : name);
  };
  await visit('');
  return result;
}

async function state(project: string, output: string) {
  const target = resolve(project, output);
  const key = createHash('sha256').update(target).digest('hex');
  const file = resolve(project, 'artifacts/.bijux-ui-build-state', `${key}.json`);
  const bytes = await readFile(file);
  return { file, target, bytes, value: JSON.parse(bytes.toString()) as Record<string, unknown> };
}

test('refused CLI checks never initialize absent artifact or state directories', async () => {
  for (const directory of [null, 'artifacts', 'artifacts/.bijux-ui-build-state']) {
    const project = await fixture();
    if (directory) await mkdir(resolve(project, directory), { recursive: true });
    const before = await snapshot(project);
    const checked = cli('check', project, 'artifacts/missing');
    assert.notEqual(checked.status, 0);
    assert.equal(checked.stdout, '');
    assert.notEqual(checked.stderr, '');
    assert.deepEqual(await snapshot(project), before);
  }
});

test('invalid attempts, versions and target identities refuse without changing the project', async () => {
  const project = await fixture();
  assert.equal(cli('build', project, 'artifacts/site').status, 0);
  const original = await state(project, 'artifacts/site');
  const values: unknown[] = [
    { ...original.value, attempt: '-'.repeat(36) },
    { ...original.value, attempt: '0'.repeat(36) },
    { ...original.value, attempt: '00000000-0000-1000-8000-000000000000' },
    { ...original.value, attempt: '00000000-0000-4000-0000-000000000000' },
    { ...original.value, attempt: 'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA' },
    { ...original.value, attempt: 1 },
    { ...original.value, schema: true },
    { ...original.value, schema: 2 },
    { ...original.value, schema: undefined },
    { ...original.value, status: 'pending' },
    { ...original.value, target: resolve(project, 'artifacts/another') },
    { ...original.value, unrelated: true }, null, [],
  ];
  for (const value of values) {
    await writeFile(original.file, JSON.stringify(value) + '\n');
    const before = await snapshot(project);
    const checked = cli('check', project, 'artifacts/site');
    assert.notEqual(checked.status, 0);
    assert.equal(checked.stdout, '');
    assert.deepEqual(await snapshot(project), before);
  }
  for (const body of ['{', JSON.stringify(original.value, null, 2), ' '.repeat(65_537)]) {
    await writeFile(original.file, body);
    const before = await snapshot(project);
    assert.notEqual(cli('check', project, 'artifacts/site').status, 0);
    assert.deepEqual(await snapshot(project), before);
  }
  await writeFile(original.file, original.bytes);
  assert.equal(cli('check', project, 'artifacts/site').status, 0);
});

test('the builder emits a closed versioned receipt with its canonical target and UUID', async () => {
  const project = await fixture();
  assert.equal(cli('build', project, 'artifacts/site').status, 0);
  const original = await state(project, 'artifacts/site');
  assert.deepEqual(Object.keys(original.value).sort(), ['attempt', 'schema', 'status', 'target']);
  assert.equal(original.value.schema, 1);
  assert.equal(original.value.target, original.target);
  assert.equal(original.value.status, 'success');
  assert.match(String(original.value.attempt), attemptPattern);
  const before = await snapshot(project);
  assert.equal(cli('check', project, 'artifacts/site').status, 0);
  assert.deepEqual(await snapshot(project), before);
});

test('a symlinked state file cannot substitute a valid receipt', async () => {
  const project = await fixture();
  assert.equal(cli('build', project, 'artifacts/site').status, 0);
  const original = await state(project, 'artifacts/site');
  const retained = resolve(project, 'artifacts/retained-state.json');
  await rename(original.file, retained);
  await symlink(retained, original.file);
  const before = await snapshot(project);
  assert.notEqual(cli('check', project, 'artifacts/site').status, 0);
  assert.deepEqual(await snapshot(project), before);
});

test('second attempts and fresh-destination recovery preserve unknown interruption locks', async () => {
  const project = await fixture();
  assert.equal(cli('build', project, 'artifacts/site').status, 0);
  const first = await state(project, 'artifacts/site');
  const firstOutput = await readFile(resolve(project, 'artifacts/site/index.html'));
  assert.notEqual(cli('build', project, 'artifacts/site').status, 0);
  const second = await state(project, 'artifacts/site');
  assert.equal(second.value.schema, 1);
  assert.equal(second.value.status, 'failed');
  assert.match(String(second.value.attempt), attemptPattern);
  assert.notEqual(second.value.attempt, first.value.attempt);
  assert.deepEqual(await readFile(resolve(project, 'artifacts/site/index.html')), firstOutput);
  assert.notEqual(cli('check', project, 'artifacts/site').status, 0);
  assert.equal(cli('build', project, 'artifacts/interrupted').status, 0);
  const interrupted = await state(project, 'artifacts/interrupted');
  const lock = interrupted.file.replace(/\.json$/, '.lock');
  await mkdir(lock);
  const before = await snapshot(project);
  assert.notEqual(cli('check', project, 'artifacts/interrupted').status, 0);
  assert.notEqual(cli('build', project, 'artifacts/interrupted').status, 0);
  assert.deepEqual(await snapshot(project), before);
  assert.equal(cli('build', project, 'artifacts/recovered').status, 0);
  assert.equal(cli('check', project, 'artifacts/recovered').status, 0);
  assert.ok((await lstat(lock)).isDirectory());
  assert.deepEqual((await state(project, 'artifacts/interrupted')).bytes, interrupted.bytes);
  assert.notEqual(cli('check', project, 'artifacts/interrupted').status, 0);
});
