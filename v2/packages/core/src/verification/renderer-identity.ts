import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const digest = (data: string | Uint8Array): string => createHash('sha256').update(data).digest('hex');

/** Identify the installed core runtime and its declared direct dependencies. */
export async function rendererIdentity(): Promise<string> {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const files: { path: string; hash: string }[] = [];
  const walk = async (directory: string): Promise<void> => {
    const entries = await readdir(directory, { withFileTypes: true });
    entries.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
    for (const entry of entries) {
      const path = join(directory, entry.name);
      if (entry.isSymbolicLink()) throw new Error('renderer runtime contains a symlink');
      if (entry.isDirectory()) await walk(path);
      else if (entry.isFile() && entry.name.endsWith('.js')) {
        files.push({ path: relative(root, path).split(sep).join('/'), hash: digest(await readFile(path)) });
      }
    }
  };
  await walk(root);
  const manifest = await readFile(new URL('../../package.json', import.meta.url));
  const bundles = await readFile(new URL('../../browser-bundles.json', import.meta.url));
  return digest(JSON.stringify({ schema: 1, node: process.version, platform: process.platform, arch: process.arch, manifest: digest(manifest), browserBundles: digest(bundles), files }));
}
