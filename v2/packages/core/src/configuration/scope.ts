export interface PublicationScope { exclude: string[] }

function exclusions(value: unknown, label: string): string[] {
  if (!Array.isArray(value) || value.length > 1000) throw new Error(`${label} must be a bounded array of root-anchored paths`);
  const patterns = value.map((pattern: unknown) => {
    if (typeof pattern !== 'string' || pattern.length > 1024 || !/^!?\/[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*(?:\/\*\*|\/)?$/.test(pattern)
        || pattern.split('/').some((part) => part === '.' || part === '..')
        || (pattern.startsWith('!') && (pattern.endsWith('/') || pattern.endsWith('/**') || !pattern.split('/').at(-1)?.includes('.')))) {
      throw new Error(`${label} supports only literal root-anchored paths, directory trees, and explicit file reinclusions`);
    }
    return pattern;
  });
  for (const [index, pattern] of patterns.entries()) {
    if (!pattern.startsWith('!')) continue;
    if (patterns.slice(index + 1).some((later) => !later.startsWith('!') && excludedByScope([later], pattern.slice(2)))) {
      throw new Error(`${label} cannot exclude a reincluded file in a later rule`);
    }
  }
  return patterns;
}

/** Scope admits root-anchored literals, complete subtrees and explicit file reinclusions. */
export function publicationScope(value: unknown, label: string): PublicationScope {
  if (value === undefined) return { exclude: [] };
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error(`${label} must be an object`);
  const scope = value as Record<string, unknown>;
  if (Object.keys(scope).some((key) => key !== 'exclude')) throw new Error(`${label} contains unsupported fields`);
  return { exclude: scope.exclude === undefined ? [] : exclusions(scope.exclude, `${label}.exclude`) };
}

export function legacyExclusions(value: unknown): string[] {
  if (value === undefined) return [];
  if (typeof value !== 'string') throw new Error('legacy exclusions must be a string');
  return exclusions(value.split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !line.startsWith('#')), 'legacy exclusions');
}

export function excludedByScope(patterns: string[], path: string, isDirectory = false): boolean {
  let excluded = false;
  for (const pattern of patterns) {
    if (pattern.startsWith('!')) {
      if (!isDirectory && path === pattern.slice(2)) excluded = false;
      continue;
    }
    const target = pattern.slice(1).replace(/\/\*\*$/, '/');
    if (target.endsWith('/')) {
      if ((isDirectory && path === target.slice(0, -1)) || path.startsWith(target)) excluded = true;
    } else if (path === target || path.startsWith(`${target}/`)) excluded = true;
  }
  return excluded;
}

/** Excluded directories must remain traversable when a declared file is reintroduced. */
export function containsReincludedFile(patterns: string[], directory: string): boolean {
  return patterns.some((pattern) => pattern.startsWith(`!/${directory}/`));
}
