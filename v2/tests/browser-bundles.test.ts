import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { checkCoreOutput } from '../tooling/output-integrity.js';

const { browserBundles, browserScript, parseBrowserBundles } = await import(pathToFileURL(resolve('packages/core/dist/browser/assets.js')).href);

test('one renamed bundle controls script tags and required package output', async () => {
  const bundles = structuredClone(browserBundles); bundles.diagram.file = 'renamed-diagram.js';
  const parsed = parseBrowserBundles({ schema: 1, bundles });
  assert.equal(browserScript('diagram', parsed.diagram.file, parsed), '<script type="module" src="renamed-diagram.js"></script>');
  assert.equal(browserScript('redirect', '../' + parsed.redirect.file, parsed), '<script src="../redirect-runtime.js"></script>');
  assert.ok(!browserScript('redirect', parsed.redirect.file, parsed).includes('type="module"'));
  await mkdir('artifacts/browser-bundle-tests', { recursive: true });
  const root = await mkdtemp(resolve('artifacts/browser-bundle-tests/renamed-')); const source = resolve(root, 'src'); const output = resolve(root, 'dist');
  await mkdir(source); await mkdir(resolve(output, 'browser'), { recursive: true });
  await writeFile(resolve(source, 'index.ts'), 'export {};'); await writeFile(resolve(output, 'index.js'), 'export {};'); await writeFile(resolve(output, 'index.d.ts'), 'export {};');
  const files = Object.values(parsed).map((bundle: any) => 'browser/' + bundle.file);
  for (const name of files) await writeFile(resolve(output, name), 'compiled bundle');
  await checkCoreOutput(source, output, files);
  await assert.rejects(checkCoreOutput(source, output), /unexpected core output|missing core output/);
});

test('missing responsibilities, duplicate files, unsafe paths and changed execution format refuse', () => {
  for (const mutate of [
    (value: any) => { delete value.bundles.search; },
    (value: any) => { value.bundles.diagram.file = value.bundles.search.file; },
    (value: any) => { value.bundles.diagram.file = '../escape.js'; },
    (value: any) => { value.bundles.diagram.entry = '../escape.ts'; },
    (value: any) => { value.bundles.redirect.format = 'esm'; },
    (value: any) => { value.bundles.search.format = 'iife'; },
  ]) { const value = { schema: 1, bundles: structuredClone(browserBundles) }; mutate(value); assert.throws(() => parseBrowserBundles(value)); }
});

test('renderer identity binds the separately packaged registry bytes', async () => {
  await mkdir('artifacts/browser-bundle-tests', { recursive: true }); const root = await mkdtemp(resolve('artifacts/browser-bundle-tests/identity-'));
  await mkdir(resolve(root, 'dist/verification'), { recursive: true }); await writeFile(resolve(root, 'package.json'), '{"type":"module"}');
  await copyFile(resolve('packages/core/dist/verification/renderer-identity.js'), resolve(root, 'dist/verification/renderer-identity.js'));
  await writeFile(resolve(root, 'browser-bundles.json'), JSON.stringify({ schema: 1, bundles: browserBundles }));
  const { rendererIdentity } = await import(pathToFileURL(resolve(root, 'dist/verification/renderer-identity.js')).href);
  const before = await rendererIdentity(); const changed = structuredClone(browserBundles); changed.diagram.file = 'changed-diagram.js';
  await writeFile(resolve(root, 'browser-bundles.json'), JSON.stringify({ schema: 1, bundles: changed }));
  assert.notEqual(await rendererIdentity(), before);
});
