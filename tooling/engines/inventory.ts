/** Inspect declared and resolved package membership without producer filesystem state. */
export const excludedEngines = Object.freeze(['astro', '@astrojs/starlight']);
const excluded = new Set(excludedEngines);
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
