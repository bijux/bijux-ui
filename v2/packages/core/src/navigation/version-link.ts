import { encodedHeading, headingFragment } from './heading-fragment.js';

export interface VersionLink {
  href: string;
  matched: boolean;
  fragmentPreserved: boolean;
}

function safeSegments(value: string): boolean {
  return !value.includes('//') && value.split('/').every((segment) => segment !== '.' && segment !== '..' && /^[A-Za-z0-9._~-]*$/.test(segment));
}

function validBase(value: string): boolean {
  return value.startsWith('/') && value.endsWith('/') && !value.includes('//') && safeSegments(value);
}

/** Choose an admitted same-page version route, with an explicit home fallback. */
export function versionLink(current: string, fromBase: string, toBase: string, pages: string[], anchors: string[] = []): VersionLink {
  if (!validBase(fromBase) || !validBase(toBase) || !current.startsWith(fromBase)) throw new Error('invalid version base or current route');
  const [path, fragment, ...extra] = current.slice(fromBase.length).split('#');
  const anchor = fragment === undefined ? null : headingFragment(fragment);
  if (path === undefined || extra.length || path.startsWith('/') || !safeSegments(path) || !path.endsWith('/') && path !== '' || fragment !== undefined && anchor === null) {
    throw new Error('invalid version route');
  }
  if (pages.some((page) => page.startsWith('/') || !safeSegments(page) || (!page.endsWith('/') && page !== ''))) throw new Error('invalid target inventory');
  const matched = pages.includes(path);
  if (!matched && !pages.includes('')) throw new Error('target version home is missing');
  const fragmentPreserved = matched && anchor !== null && anchors.some((entry) => {
    const [page, value, ...rest] = entry.split('#');
    return !rest.length && page === path && value !== undefined && headingFragment(value) === anchor;
  });
  return { href: `${toBase}${matched ? path : ''}${fragmentPreserved ? `#${encodedHeading(anchor!)}` : ''}`, matched, fragmentPreserved };
}
