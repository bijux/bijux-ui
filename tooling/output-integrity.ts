import { lstat, readdir } from 'node:fs/promises';
import { relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

const bundles = new Set(['browser/diagram-runtime.js', 'browser/search-runtime.js', 'browser/redirect-runtime.js', 'browser/code-copy-runtime.js', 'browser/mermaid-broker-runtime.js', 'browser/mermaid-client-runtime.js']);

/** Refuse unexpected generated files without deleting potentially valuable data. */
export async function checkCoreOutput(source: string, output: string): Promise<void> {
  const walk = async (directory: string): Promise<void> => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = resolve(directory, entry.name);
      if (entry.isSymbolicLink()) throw new Error(`unexpected symlink in core output: ${path}`);
      if (entry.isDirectory()) { await walk(path); continue; }
      if (!entry.isFile()) throw new Error(`unexpected entry in core output: ${path}`);
      const name = relative(output, path).split(sep).join('/');
      if (bundles.has(name)) continue;
      const stem = name.endsWith('.d.ts') ? name.slice(0, -5) : name.endsWith('.js') ? name.slice(0, -3) : undefined;
      if (stem === undefined) throw new Error(`unexpected file in core output: ${name}`);
      let exists = false;
      try { exists = (await lstat(resolve(source, `${stem}.ts`))).isFile(); } catch { /* Missing source means the output is stale. */ }
      if (!exists) throw new Error(`stale or unexpected core output: ${name}`);
    }
  };
  await walk(output);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await checkCoreOutput(resolve('packages/core/src'), resolve('packages/core/dist'));
}
