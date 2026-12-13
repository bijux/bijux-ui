import { posix } from 'node:path';

type SearchPage = { output: string; label: string; text: string };

/** Index rendered main-content text in deterministic source-tree order. */
export function searchIndex(pages: SearchPage[]): string {
  const entries = pages.map((page) => {
    const directory = posix.dirname(page.output);
    return { title: page.label, href: directory === '.' ? './' : `${directory}/`, text: page.text };
  });
  const result = JSON.stringify(entries).replaceAll('&', '\\u0026').replaceAll('<', '\\u003c').replaceAll('>', '\\u003e') + '\n';
  if (Buffer.byteLength(result, 'utf8') > 26_214_400) throw new Error('search index exceeds size limit');
  return result;
}
