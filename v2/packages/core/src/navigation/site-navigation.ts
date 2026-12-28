import { posix } from 'node:path';
import type { ConfiguredNavigation } from '../configuration/navigation.js';
import type { MarkdownHeading } from '../rendering/markdown.js';
import { interfaceLanguage } from '../configuration/language.js';
import { encodedHeading } from './heading-fragment.js';

export type PlannedNavigation =
  | { kind: 'page'; label: string; source: string; output: string; route: string; anchor: string | null }
  | { kind: 'section'; label: string; children: PlannedNavigation[] };

type Page = { source: string; output: string; headings: MarkdownHeading[] };

/** Bind configured order to admitted pages without treating navigation as publication permission. */
export function planNavigation(entries: ConfiguredNavigation[], pages: Page[], basePath: string): PlannedNavigation[] {
  const bySource = new Map(pages.map((page) => [page.source, page]));
  return entries.map((entry): PlannedNavigation => {
    if ('children' in entry) return { kind: 'section', label: entry.label, children: planNavigation(entry.children, pages, basePath) };
    const [source, anchor] = entry.page.split('#');
    const page = bySource.get(source!);
    if (!page) throw new Error(`navigation page is missing: ${entry.page}`);
    if (anchor && !page.headings.some((heading) => heading.id === anchor)) throw new Error(`navigation heading is missing: ${entry.page}`);
    const directory = posix.dirname(page.output);
    const route = `${basePath}${directory === '.' ? '' : `${directory}/`}${anchor ? `#${encodedHeading(anchor)}` : ''}`;
    return { kind: 'page', label: entry.label, source: page.source, output: page.output, route, anchor: anchor ?? null };
  });
}

const escape = (value: string): string => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');

/** Use output-relative links so nested deployments preserve their configured base path. */
export function renderNavigation(entries: PlannedNavigation[], fromOutput: string, language = interfaceLanguage): string {
  if (!entries.length) return '';
  const list = (items: PlannedNavigation[]): string => `<ul${language === interfaceLanguage ? '' : ` lang="${escape(language)}"`}>${items.map((item) => {
    if (item.kind === 'section') return `<li><span>${escape(item.label)}</span>${list(item.children)}</li>`;
    const relative = posix.relative(posix.dirname(fromOutput), posix.dirname(item.output)) || '.';
    return `<li><a href="${escape(`${relative}/${item.anchor ? `#${encodedHeading(item.anchor)}` : ''}`)}">${escape(item.label)}</a></li>`;
  }).join('')}</ul>`;
  return `<nav class="site-tree"${language === interfaceLanguage ? '' : ` lang="${interfaceLanguage}"`} aria-label="Documentation">${list(entries)}</nav>`;
}
