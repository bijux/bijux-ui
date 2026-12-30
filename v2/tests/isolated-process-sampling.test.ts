import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';

async function slowSampler(delay = '1.5') {
  const root = resolve('../artifacts/diagnostic-sampling-tests');
  await mkdir(root, { recursive: true });
  const directory = await mkdtemp(resolve(root, 'observer-'));
  const script = resolve(directory, 'ps');
  const marker = resolve(directory, 'observer-finished');
  await writeFile(script, `#!/bin/sh\nprintf "start\\n" >> "$OBSERVER_STARTS"\n/bin/sleep ${delay}\nprintf finished > "$OBSERVER_MARKER"\n`);
  await chmod(script, 0o755);
  return { directory, marker };
}

function runWithSlowSampler(directory: string, marker: string, childScript: string, timeout: number) {
  const module = pathToFileURL(resolve('tooling/isolated-process.ts')).href;
  const runner = `const { runIsolated } = await import(${JSON.stringify(module)});
const result = await runIsolated(process.execPath, ['-e', ${JSON.stringify(childScript)}], process.cwd(), process.env, ${timeout}, 8192, 50);
console.log(JSON.stringify({ status: result.status, milliseconds: result.milliseconds, log: result.log.toString(), samples: result.samples }));`;
  return spawnSync(process.execPath, ['--input-type=module', '-e', runner], {
    cwd: resolve('.'), encoding: 'utf8', timeout: 5_000,
    env: { ...process.env, PATH: directory, OBSERVER_MARKER: marker, OBSERVER_STARTS: resolve(directory, 'starts') },
  });
}

test('slow sampling cannot delay timeout or discard output', { skip: process.platform === 'win32' }, async () => {
  const { directory, marker } = await slowSampler();
  const result = runWithSlowSampler(directory, marker, 'process.stdout.write("before-timeout\\n"); setTimeout(() => {}, 5000)', 200);
  assert.equal(result.status, 0, result.stderr);
  const observed = JSON.parse(result.stdout);
  assert.equal(observed.status, 'timeout');
  assert.match(observed.log, /before-timeout/);
  assert.ok(observed.milliseconds < 1_300, `timeout took ${observed.milliseconds} ms`);
  assert.equal((await readFile(resolve(directory, 'starts'), 'utf8')).trim().split('\n').length, 1);
  await new Promise((done) => setTimeout(done, 1_700));
  await assert.rejects(stat(marker), { code: 'ENOENT' });
});

test('an unavailable observer does not change a successful command', { skip: process.platform === 'win32' }, async () => {
  const { directory, marker } = await slowSampler();
  const result = runWithSlowSampler(resolve(directory, 'missing'), marker, 'setTimeout(() => console.log("completed"), 150)', 3_000);
  assert.equal(result.status, 0, result.stderr);
  const observed = JSON.parse(result.stdout);
  assert.equal(observed.status, 'passed');
  assert.match(observed.log, /completed/);
  assert.ok(observed.samples.some((sample: { error?: string }) => sample.error));
});

test('a stuck observer times out without terminating the measured command', { skip: process.platform === 'win32' }, async () => {
  const { directory, marker } = await slowSampler('4');
  const result = runWithSlowSampler(directory, marker, 'setTimeout(() => console.log("completed"), 2300)', 4_000);
  assert.equal(result.status, 0, result.stderr);
  const observed = JSON.parse(result.stdout);
  assert.equal(observed.status, 'passed');
  assert.match(observed.log, /completed/);
  assert.ok(observed.samples.some((sample: { error?: string }) => sample.error === 'process observation timed out'));
});

test('a short successful child does not wait for an unfinished observer', { skip: process.platform === 'win32' }, async () => {
  const { directory, marker } = await slowSampler();
  const result = runWithSlowSampler(directory, marker, 'console.log("completed")', 3_000);
  assert.equal(result.status, 0, result.stderr);
  const observed = JSON.parse(result.stdout);
  assert.equal(observed.status, 'passed');
  assert.match(observed.log, /completed/);
  assert.ok(observed.milliseconds < 1_300, `completion took ${observed.milliseconds} ms`);
  await new Promise((done) => setTimeout(done, 1_700));
  await assert.rejects(stat(marker), { code: 'ENOENT' });
});
