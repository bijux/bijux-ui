import { posix } from 'node:path';
import { encodedHeading } from './heading-fragment.js';

type SearchPage = { language: string; output: string; label: string; text: string; headings: { level: number; id: string; text: string }[] };

/** Index rendered main-content text in deterministic source-tree order. */
export function searchIndex(pages: SearchPage[]): string {
  const entries = pages.flatMap((page) => {
    const directory = posix.dirname(page.output);
    const href = directory === '.' ? './' : `${directory}/`;
    return [
      { title: page.label, href, text: page.text, language: page.language },
      ...page.headings.filter((heading) => heading.level > 1 && heading.text.trim()).map((heading) => ({
        title: `${page.label} — ${heading.text}`, href: `${href}#${encodedHeading(heading.id)}`, text: heading.text, language: page.language,
      })),
    ];
  });
  if (entries.length > 10_000) throw new Error('search index exceeds entry limit');
  const result = JSON.stringify(entries).replaceAll('&', '\\u0026').replaceAll('<', '\\u003c').replaceAll('>', '\\u003e') + '\n';
  if (Buffer.byteLength(result, 'utf8') > 26_214_400) throw new Error('search index exceeds size limit');
  return result;
}
