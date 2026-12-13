export interface PublicationScope { exclude: string[] }

function exclusions(value: unknown, label: string): string[] {
  if (!Array.isArray(value) || value.length > 1000) throw new Error(`${label} must be a bounded array of root-anchored paths`);
  return value.map((pattern: unknown) => {
    if (typeof pattern !== 'string' || pattern.length > 1024 || !/^\/[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*\/?$/.test(pattern)
        || pattern.split('/').some((part) => part === '.' || part === '..')) {
      throw new Error(`${label} supports only literal root-anchored paths`);
    }
    return pattern;
  });
}

/** Scope only admits literal exclusions; globbing and re-inclusion remain unsupported. */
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
  return patterns.some((pattern) => {
    const target = pattern.slice(1);
    if (target.endsWith('/')) return (isDirectory && path === target.slice(0, -1)) || path.startsWith(target);
    return path === target || path.startsWith(`${target}/`);
  });
}
