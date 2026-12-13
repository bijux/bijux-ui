import { execFileSync } from 'node:child_process';
import { build } from 'esbuild';

execFileSync(process.execPath, ['node_modules/typescript/bin/tsc', '-b'], { stdio: 'inherit' });
await build({
  entryPoints: ['packages/core/src/browser/diagrams.ts'],
  outfile: 'packages/core/dist/browser/diagram-runtime.js',
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  minify: true,
  legalComments: 'inline',
});
await build({
  entryPoints: ['packages/core/src/browser/search.ts'],
  outfile: 'packages/core/dist/browser/search-runtime.js',
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  minify: true,
  legalComments: 'inline',
});
await build({
  entryPoints: ['packages/core/src/browser/redirect.ts'],
  outfile: 'packages/core/dist/browser/redirect-runtime.js',
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: 'es2022',
  minify: true,
  legalComments: 'inline',
});
await build({
  entryPoints: ['packages/core/src/browser/code-copy.ts'],
  outfile: 'packages/core/dist/browser/code-copy-runtime.js',
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  minify: true,
  legalComments: 'inline',
});
for (const name of ['mermaid-broker', 'mermaid-client']) {
  await build({
    entryPoints: [`packages/core/src/browser/${name}.ts`],
    outfile: `packages/core/dist/browser/${name}-runtime.js`,
    bundle: true, format: 'iife', platform: 'browser', target: 'es2022', minify: true, legalComments: 'inline',
  });
}
execFileSync(process.execPath, ['tooling/output-integrity.ts'], { stdio: 'inherit' });
