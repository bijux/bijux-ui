import { lstat, readFile, realpath } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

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
const excluded = new Set(['astro', '@astrojs/starlight']);
const dependencyFields = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'];

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Check the declared and resolved inventory of a complete npm v3 lock. */
export function inspectLock(value: unknown): void {
  if (!record(value) || value.lockfileVersion !== 3 || !record(value.packages) || !record(value.packages[''])) {
    throw new Error('expected an npm v3 lockfile with a package inventory');
  }
  for (const [path, entry] of Object.entries(value.packages)) {
    if (!record(entry)) throw new Error(`invalid npm package entry: ${path}`);
    for (const name of excluded) {
      if (path === `node_modules/${name}` || path.endsWith(`/node_modules/${name}`) || entry.name === name) {
        throw new Error(`excluded engine package in lock: ${path}`);
      }
    }
    for (const field of dependencyFields) {
      const deps = entry[field] ?? {};
      if (!record(deps)) throw new Error(`invalid dependency inventory: ${path}`);
      for (const [name, version] of Object.entries(deps)) {
        const alias = typeof version === 'string' && [...excluded].some(item =>
          version === `npm:${item}` || version.startsWith(`npm:${item}@`));
        if (excluded.has(name) || alias) throw new Error(`excluded engine dependency in lock: ${name}`);
      }
    }
  }
}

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
