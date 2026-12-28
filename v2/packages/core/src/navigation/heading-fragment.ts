import { documentPath } from '../content/document-path.js';

/** Decode one URL component while retaining the exact rendered heading identity. */
export function headingFragment(value: string): string | null {
  let decoded: string;
  try { decoded = decodeURIComponent(value); } catch { return null; }
  return /^[\p{L}\p{M}\p{N}_-]+$/u.test(decoded) ? decoded : null;
}

export function encodedHeading(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`);
}

/** Keep source-path admission separate from the optional, decoded heading ID. */
export function documentTarget(value: string): { source: string; anchor: string | null } | null {
  const [source, fragment, ...extra] = value.split('#');
  if (source === undefined || !documentPath(source) || extra.length) return null;
  const anchor = fragment === undefined ? null : headingFragment(fragment);
  if (fragment !== undefined && anchor === null) return null;
  return { source, anchor };
}
