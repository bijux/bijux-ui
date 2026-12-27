import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { inspectAmbient, inspectLine, inspectLock, locks, moduleRoots } from '../tooling/engine-boundary.ts';

test('a complete clean lock passes', () => {
  inspectLock({ lockfileVersion: 3, packages: { '': {}, 'node_modules/safe': { version: '1.0.0' } } });
});

test('direct, nested and aliased experimental engines fail', () => {
  for (const packages of [
    { '': { dependencies: { astro: '^1' } } },
    { '': {}, 'node_modules/other/node_modules/@astrojs/starlight': {} },
    { '': { dependencies: { renderer: 'npm:@astrojs/starlight@1.0.0' } } },
    { '': { dependencies: { renderer: 'npm:astro' } } },
    { '': {}, 'node_modules/alias': { name: 'astro' } },
  ]) assert.throws(() => inspectLock({ lockfileVersion: 3, packages }));
});

test('an incomplete or malformed lock fails', () => {
  for (const lock of [{}, { lockfileVersion: 2, packages: { '': {} } },
    { lockfileVersion: 3, packages: {} }, { lockfileVersion: 3, packages: { '': { dependencies: [] } } }]) {
    assert.throws(() => inspectLock(lock));
  }
});

test('contamination fails only the affected line', async () => {
  const artifactRoot = fileURLToPath(new URL('../artifacts/engine-boundary-tests/', import.meta.url));
  await mkdir(artifactRoot, { recursive: true });
  const directory = await mkdtemp(resolve(artifactRoot, 'boundary-'));
  const clean = JSON.stringify({ lockfileVersion: 3, packages: { '': {} } });
  const bad = JSON.stringify({ lockfileVersion: 3, packages: { '': { dependencies: { astro: '1' } } } });
  try {
    for (const path of [...locks.mkdocs, ...locks.node]) {
      await mkdir(dirname(resolve(directory, path)), { recursive: true });
      await writeFile(resolve(directory, path), clean);
    }
    for (const path of [...moduleRoots.mkdocs, ...moduleRoots.node]) {
      await mkdir(resolve(directory, path), { recursive: true });
    }
    for (const [affected, independent] of [['mkdocs', 'node'], ['node', 'mkdocs']] as const) {
      const path = resolve(directory, locks[affected][0]);
      await writeFile(path, bad);
      await assert.rejects(inspectLine(directory, affected));
      await inspectLine(directory, independent);
      await writeFile(path, clean);
    }
  } finally {
    await rm(directory, { recursive: true });
  }
});

test('an engine in an ancestor node_modules is rejected', async () => {
  const artifactRoot = fileURLToPath(new URL('../artifacts/engine-boundary-tests/', import.meta.url));
  await mkdir(artifactRoot, { recursive: true });
  const directory = await mkdtemp(resolve(artifactRoot, 'ambient-'));
  try {
    const source = resolve(directory, 'checkout/packages/core');
    await mkdir(source, { recursive: true });
    await inspectAmbient(source, directory);
    await mkdir(resolve(directory, 'checkout/node_modules/@astrojs/starlight'), { recursive: true });
    await assert.rejects(inspectAmbient(source, directory), /available outside the lock/);
  } finally {
    await rm(directory, { recursive: true });
  }
});

test('an unavailable experiment cannot be imported', async () => {
  await assert.rejects(import('@astrojs/starlight'), { code: 'ERR_MODULE_NOT_FOUND' });
});
