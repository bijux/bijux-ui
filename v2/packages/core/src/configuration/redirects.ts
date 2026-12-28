import { documentPath } from '../content/document-path.js';
import { documentTarget } from '../navigation/heading-fragment.js';

export interface ConfiguredRedirect { from: string; to: string }

/** Restrict redirects to source documents and optional heading anchors in this site. */
export function configuredRedirects(value: unknown, label: string): ConfiguredRedirect[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 1000) throw new Error(`${label} must be a bounded array`);
  const seen = new Set<string>();
  return value.map((item: unknown) => {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) throw new Error(`${label} contains an invalid entry`);
    const entry = item as Record<string, unknown>;
    const target = typeof entry.to === 'string' ? documentTarget(entry.to) : null;
    if (Object.keys(entry).sort().join(',') !== 'from,to' || typeof entry.from !== 'string'
        || !documentPath(entry.from) || target === null) {
      throw new Error(`${label} requires local Markdown paths and an optional target heading`);
    }
    if (seen.has(entry.from)) throw new Error(`${label} contains a duplicate source`);
    seen.add(entry.from);
    return { from: entry.from, to: target.source + (target.anchor === null ? '' : `#${target.anchor}`) };
  });
}
