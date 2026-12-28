import { lstat, readFile, realpath } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { excludedEngines as excluded, inspectLock } from './engines/inventory.ts';
export { inspectLock } from './engines/inventory.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
export const locks = {
  mkdocs: ['v1/tests/bijux-docs/package-lock.json', 'v1/shared/bijux-docs/tooling/diagrams/package-lock.json'],
  node: ['v2/package-lock.json'],
} as const;
export type Line = keyof typeof locks;
export const moduleRoots = {
  mkdocs: ['v1/tests/bijux-docs', 'v1/shared/bijux-docs/tooling/diagrams'],
  node: ['v2', 'v2/packages/core', 'v2/packages/cli', 'v2/tooling'],
} as const;

export async function inspectLine(directory: string, line: Line): Promise<void> {
  for (const path of locks[line]) {
    inspectLock(JSON.parse(await readFile(resolve(directory, path), 'utf8')) as unknown);
    process.stdout.write(`Engine boundary verified: ${path}\n`);
  }
  for (const path of moduleRoots[line]) await inspectAmbient(resolve(directory, path));
}

/** Node can resolve packages from any ancestor, even when they are absent from a lock. */
export async function inspectAmbient(start: string, boundary?: string): Promise<void> {
  let current = await realpath(start);
  const stop = boundary === undefined ? undefined : await realpath(boundary);
  for (;;) {
    for (const name of excluded) {
      const candidate = resolve(current, 'node_modules', name);
      try {
        await lstat(candidate);
        throw new Error(`excluded engine available outside the lock: ${candidate}`);
      } catch (error: unknown) {
        if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
      }
    }
    if (current === stop || dirname(current) === current) return;
    current = dirname(current);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const line = process.argv[2] === '--line' ? process.argv[3] : undefined;
  if ((line !== 'node' && line !== 'mkdocs') || process.argv.length !== 4) {
    process.stderr.write('Usage: node tooling/engine-boundary.ts --line node|mkdocs\n');
    process.exitCode = 2;
  } else {
    inspectLine(root, line).catch((error: unknown) => {
      process.stderr.write(`ERROR: ${error instanceof Error ? error.message : String(error)}\n`);
      process.exitCode = 1;
    });
  }
}
