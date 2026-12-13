import { posix } from 'node:path';

/** Map an admitted Markdown source to its directory-style HTML output. */
export function documentOutput(path: string): string {
  const stem = path.slice(0, -3);
  const route = posix.basename(stem) === 'index' ? posix.dirname(stem) : stem;
  return route === '.' ? 'index.html' : `${route}/index.html`;
}
