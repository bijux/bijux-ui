import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const { qualifyNode } = await import(pathToFileURL(resolve('../tooling/packaging/qualify-node.ts')).href);
const receipt = await qualifyNode(process.cwd(), process.argv.slice(2));
const root = resolve('.');
const { browserBundles } = await import(pathToFileURL(resolve('packages/core/dist/browser/assets.js')).href);
for (const descriptor of Object.values(browserBundles) as { entry: string; format: 'esm' | 'iife' }[]) {
  await build({ entryPoints: ['packages/core/src/' + descriptor.entry], bundle: true, platform: 'browser', format: descriptor.format, target: 'es2022', write: false, logLevel: 'silent' });
}
await assert.rejects(build({ stdin: { contents: "import 'node:fs';", resolveDir: root }, bundle: true, platform: 'browser', write: false, logLevel: 'silent' }), /Could not resolve "node:fs"/);


process.stdout.write(JSON.stringify(receipt) + '\n');
