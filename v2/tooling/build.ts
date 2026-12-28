import { execFileSync } from 'node:child_process';
import { build } from 'esbuild';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

execFileSync(process.execPath, ['node_modules/typescript/bin/tsc', '-b'], { stdio: 'inherit' });
const { browserBundles } = await import(pathToFileURL(resolve('packages/core/dist/browser/assets.js')).href);
await mkdir('artifacts/browser-bundles', { recursive: true });
for (const [kind, descriptor] of Object.entries(browserBundles) as [string, { entry: string; file: string; format: 'esm' | 'iife' }][]) {
  const outfile = 'packages/core/dist/browser/' + descriptor.file;
  const result = await build({ entryPoints: ['packages/core/src/' + descriptor.entry], outfile,
    bundle: true, format: descriptor.format, platform: 'browser', target: 'es2022', minify: true, legalComments: 'inline', metafile: true });
  await writeFile('artifacts/browser-bundles/' + kind + '.json', JSON.stringify({ schema: 1, ...descriptor,
    output_sha256: createHash('sha256').update(await readFile(outfile)).digest('hex'), metafile: result.metafile }, null, 2) + '\n');
}
execFileSync(process.execPath, ['tooling/output-integrity.ts'], { stdio: 'inherit' });
