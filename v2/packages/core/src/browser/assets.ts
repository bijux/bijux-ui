import { readFileSync } from 'node:fs';

export type BrowserBundleKind = 'diagram' | 'search' | 'redirect' | 'codeCopy';
export interface BrowserBundle { entry: string; file: string; format: 'esm' | 'iife' }
export type BrowserBundles = Record<BrowserBundleKind, BrowserBundle>;
const kinds: BrowserBundleKind[] = ['diagram', 'search', 'redirect', 'codeCopy'];

export function parseBrowserBundles(value: unknown): BrowserBundles {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('browser bundle contract is unavailable');
  const document = value as Record<string, unknown>;
  if (document.schema !== 1 || Object.keys(document).sort().join(',') !== 'bundles,schema'
      || !document.bundles || typeof document.bundles !== 'object' || Array.isArray(document.bundles)) throw new Error('browser bundle schema is unsupported');
  const entries = document.bundles as Record<string, unknown>;
  if (Object.keys(entries).sort().join(',') !== [...kinds].sort().join(',')) throw new Error('browser bundle responsibilities are incomplete');
  const files = new Set<string>(); const sources = new Set<string>();
  for (const kind of kinds) {
    const raw = entries[kind];
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('browser bundle entry is incomplete');
    const entry = raw as Record<string, unknown>;
    if (Object.keys(entry).sort().join(',') !== 'entry,file,format' || typeof entry.entry !== 'string'
        || !/^browser\/[a-z][a-z0-9-]*\.ts$/.test(entry.entry) || typeof entry.file !== 'string'
        || !/^[a-z][a-z0-9-]*\.js$/.test(entry.file) || entry.format !== (kind === 'redirect' ? 'iife' : 'esm')
        || files.has(entry.file) || sources.has(entry.entry)) throw new Error('browser bundle name, source or execution format is not admitted');
    files.add(entry.file); sources.add(entry.entry);
  }
  return entries as BrowserBundles;
}

export const browserBundles = parseBrowserBundles(JSON.parse(readFileSync(new URL('../../browser-bundles.json', import.meta.url), 'utf8')));
const escape = (value: string): string => value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

/** Redirects execute synchronously; interactive page bundles remain modules. */
export function browserScript(kind: BrowserBundleKind, href: string, registry: BrowserBundles = browserBundles): string {
  return `<script${registry[kind].format === 'esm' ? ' type="module"' : ''} src="${escape(href)}"></script>`;
}
