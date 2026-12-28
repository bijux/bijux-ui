import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, symlink, unlink, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { checkCoreOutput } from '../tooling/output-integrity.js';

const required = ['domain/current.js', 'domain/current.d.ts', 'browser/diagram-runtime.js',
  'browser/search-runtime.js', 'browser/redirect-runtime.js', 'browser/code-copy-runtime.js'];
async function fixture() {
  await mkdir('artifacts/output-integrity-tests', { recursive: true });
  const root = await mkdtemp(resolve('artifacts/output-integrity-tests/check-'));
  const source = resolve(root, 'src'); const output = resolve(root, 'dist');
  await mkdir(resolve(source, 'domain'), { recursive: true }); await mkdir(output);
  await writeFile(resolve(source, 'domain/current.ts'), 'export const value = 1;\n');
  return { root, source, output };
}
async function complete(output: string) {
  for (const name of required) { await mkdir(resolve(output, name, '..'), { recursive: true }); await writeFile(resolve(output, name), 'compiled member\n'); }
}

test('empty or missing runtime, declaration and bundled output cannot pass complete inventory', async () => {
  const { source, output } = await fixture();
  await assert.rejects(checkCoreOutput(source, output), /missing core output/);
  await complete(output); await checkCoreOutput(source, output);
  for (const name of required) {
    await unlink(resolve(output, name));
    await assert.rejects(checkCoreOutput(source, output), /missing core output/, name);
    await writeFile(resolve(output, name), 'compiled member\n');
  }
});

test('stale and aliased output remains untouched when inventory refuses it', async () => {
  const { source, output, root } = await fixture(); await complete(output);
  const stale = resolve(output, 'old.js'); await writeFile(stale, 'preserve this file\n');
  await assert.rejects(checkCoreOutput(source, output), /stale or unexpected core output: old\.js/);
  assert.equal(await readFile(stale, 'utf8'), 'preserve this file\n'); await unlink(stale);
  await symlink(resolve(output, required[0]!), resolve(output, 'linked.js'));
  await assert.rejects(checkCoreOutput(source, output), /symlink/);
  await unlink(resolve(output, 'linked.js'));
  await symlink(output, resolve(root, 'aliased-dist'));
  await assert.rejects(checkCoreOutput(source, resolve(root, 'aliased-dist')), /physical directory/);
});

test('ambient declarations require no runtime emission and empty source refuses', async () => {
  const { source, output } = await fixture(); await complete(output);
  await writeFile(resolve(source, 'types.d.ts'), 'declare module "fixture";\n');
  await checkCoreOutput(source, output);
  await unlink(resolve(source, 'domain/current.ts'));
  await unlink(resolve(output, 'domain/current.js')); await unlink(resolve(output, 'domain/current.d.ts'));
  await assert.rejects(checkCoreOutput(source, output), /no core TypeScript source/);
});
