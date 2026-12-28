import { lstat, readFile, readdir } from 'node:fs/promises';
import { relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

async function declaredBundles(): Promise<string[]> {
  const value = JSON.parse(await readFile(resolve('packages/core/browser-bundles.json'), 'utf8')) as { schema?: unknown; bundles?: Record<string, { file?: unknown }> };
  if (value.schema !== 1 || !value.bundles || typeof value.bundles !== 'object') throw new Error('browser bundle output inventory is unavailable');
  return Object.values(value.bundles).map(entry => {
    if (!entry || typeof entry.file !== 'string' || !/^[a-z][a-z0-9-]*\.js$/.test(entry.file)) throw new Error('browser bundle output is not a canonical filename');
    return 'browser/' + entry.file;
  });
}

/** Require complete compiler and browser outputs without deleting existing data. */
export async function checkCoreOutput(source: string, output: string, bundleFiles?: readonly string[]): Promise<void> {
  const bundles = new Set(bundleFiles ?? await declaredBundles());
  if (bundles.size !== 4 || [...bundles].some(name => !/^browser\/[a-z][a-z0-9-]*\.js$/.test(name))) throw new Error('browser bundle output inventory is incomplete');
  source = resolve(source); output = resolve(output);
  for (const directory of [source, output]) {
    if (!(await lstat(directory)).isDirectory()) throw new Error(`core source and output require a physical directory: ${directory}`);
  }
  const expected = new Set(bundles); let modules = 0;
  const inventory = async (directory: string): Promise<void> => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = resolve(directory, entry.name);
      if (entry.isSymbolicLink() || !(entry.isDirectory() || entry.isFile())) throw new Error(`unexpected core source entry: ${path}`);
      if (entry.isDirectory()) { await inventory(path); continue; }
      if (!entry.name.endsWith('.ts') || entry.name.endsWith('.d.ts')) continue;
      const name = relative(source, path).split(sep).join('/').slice(0, -3);
      if (bundles.has(name + '.js')) throw new Error('browser bundle collides with compiler output: ' + name);
      expected.add(name + '.js'); expected.add(name + '.d.ts'); modules++;
    }
  };
  await inventory(source);
  if (!modules) throw new Error('no core TypeScript source is available');
  const observed = new Set<string>();
  const walk = async (directory: string): Promise<void> => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = resolve(directory, entry.name);
      if (entry.isSymbolicLink()) throw new Error(`unexpected symlink in core output: ${path}`);
      if (entry.isDirectory()) { await walk(path); continue; }
      if (!entry.isFile()) throw new Error(`unexpected entry in core output: ${path}`);
      const name = relative(output, path).split(sep).join('/');
      if (!expected.has(name)) throw new Error(`stale or unexpected core output: ${name}`);
      observed.add(name);
    }
  };
  await walk(output);
  const missing = [...expected].filter(name => !observed.has(name)).sort();
  if (missing.length) throw new Error(`missing core output: ${missing.join(', ')}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await checkCoreOutput(resolve('packages/core/src'), resolve('packages/core/dist'));
}
