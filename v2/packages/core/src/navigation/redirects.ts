import { posix } from 'node:path';
import { documentLanguage, interfaceLanguage } from '../configuration/language.js';
import type { ConfiguredRedirect } from '../configuration/redirects.js';
import { excludedByScope, type PublicationScope } from '../configuration/scope.js';
import type { MarkdownHeading } from '../rendering/markdown.js';
import { documentOutput } from './routes.js';
import { browserBundles, browserScript } from '../browser/assets.js';
import { encodedHeading } from './heading-fragment.js';

export interface PlannedRedirect { from: string; to: string; output: string; target: string; route: string; href: string; canonicalUrl: string | null }
type Page = { source: string; output: string; headings: MarkdownHeading[] };

/** Resolve aliases to admitted pages and reject conflicts before writing output. */
export function planRedirects(entries: ConfiguredRedirect[], pages: Page[], basePath: string, scope: PublicationScope, siteUrl?: string): PlannedRedirect[] {
  const occupied = new Set(pages.map((page) => page.output.toLowerCase()));
  const sources = new Map(pages.map((page) => [page.source, page]));
  return entries.map((entry) => {
    if (excludedByScope(scope.exclude, entry.from)) throw new Error(`redirect source is excluded: ${entry.from}`);
    const output = documentOutput(entry.from);
    if (occupied.has(output.toLowerCase())) throw new Error(`redirect output collides: ${entry.from}`);
    occupied.add(output.toLowerCase());
    const [targetSource, anchor] = entry.to.split('#');
    const target = sources.get(targetSource!);
    if (!target) throw new Error(`redirect target is missing: ${entry.to}`);
    if (anchor && !target.headings.some((heading) => heading.id === anchor)) throw new Error(`redirect heading is missing: ${entry.to}`);
    const directory = posix.dirname(target.output);
    const route = `${basePath}${directory === '.' ? '' : `${directory}/`}${anchor ? `#${encodedHeading(anchor)}` : ''}`;
    const relative = posix.relative(posix.dirname(output), directory) || '.';
    const href = `${relative}/${anchor ? `#${encodedHeading(anchor)}` : ''}`;
    const canonicalUrl = siteUrl === undefined ? null : new URL(directory === '.' ? './' : `${directory}/`, siteUrl).href;
    return { ...entry, output, target: target.source, route, href, canonicalUrl };
  });
}

const escape = (value: string): string => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');

/** Keep an ordinary link as a fallback when automatic refresh is unavailable. */
export function renderRedirect(redirect: PlannedRedirect, selectedLanguage = interfaceLanguage): string {
  const language = documentLanguage(selectedLanguage, 'redirect language');
  const uiLanguage = language === interfaceLanguage ? '' : ` lang="${interfaceLanguage}"`;
  const href = escape(redirect.href);
  const canonical = redirect.canonicalUrl === null ? '' : `<link rel="canonical" href="${escape(redirect.canonicalUrl)}">`;
  const script = browserScript('redirect', posix.relative(posix.dirname(redirect.output), browserBundles.redirect.file));
  return `<!doctype html>\n<html lang="${escape(language)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><meta name="bijux:redirect" content="${href}">${script}<meta http-equiv="refresh" content="0; url=${href}">${canonical}<title${uiLanguage}>Page moved</title></head><body><main${uiLanguage}><h1>Page moved</h1><p><a href="${href}">Continue to the new page</a></p></main></body></html>\n`;
}
