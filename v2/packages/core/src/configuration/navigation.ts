import { documentTarget } from '../navigation/heading-fragment.js';

export type ConfiguredNavigation =
  | { label: string; page: string }
  | { label: string; children: ConfiguredNavigation[] };

/** Validate the small native navigation model without inferring publication scope. */
export function configuredNavigation(value: unknown, label: string): ConfiguredNavigation[] {
  let count = 0;
  const parse = (entries: unknown, depth: number): ConfiguredNavigation[] => {
    if (!Array.isArray(entries) || depth > 20) throw new Error(`${label} must be a bounded array`);
    return entries.map((item: unknown) => {
      count += 1;
      if (count > 1000 || typeof item !== 'object' || item === null || Array.isArray(item)) throw new Error(`${label} contains an invalid entry`);
      const entry = item as Record<string, unknown>;
      if (typeof entry.label !== 'string' || !entry.label.trim() || entry.label.length > 200 || /[\u0000-\u001f\u007f]/.test(entry.label)) {
        throw new Error(`${label} entry requires a nonempty label`);
      }
      const keys = Object.keys(entry);
      if (keys.some((key) => !['label', 'page', 'children'].includes(key)) || ('page' in entry) === ('children' in entry)) {
        throw new Error(`${label} entry requires exactly one page or children`);
      }
      if ('page' in entry) {
        const target = typeof entry.page === 'string' ? documentTarget(entry.page) : null;
        if (target === null) {
          throw new Error(`${label} page must be a relative Markdown path with an optional heading anchor`);
        }
        return { label: entry.label, page: target.source + (target.anchor === null ? '' : `#${target.anchor}`) };
      }
      const children = parse(entry.children, depth + 1);
      if (!children.length) throw new Error(`${label} section must contain entries`);
      return { label: entry.label, children };
    });
  };
  return parse(value, 0);
}
