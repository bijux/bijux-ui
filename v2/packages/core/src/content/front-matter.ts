import { parseDocument } from 'yaml';
import { documentLanguage } from '../configuration/language.js';

const supported = ['title', 'language', 'description', 'audience', 'type', 'status', 'owner', 'last_reviewed', 'review_scope'] as const;
export type Metadata = Partial<Record<(typeof supported)[number], string>>;

/** Parse a bounded set of declarative front-matter fields without resolving aliases. */
export function parseSiteDocument(source: string): { body: string; metadata: Metadata } {
  if (!/^\uFEFF?---[ \t]*\r?\n/.test(source)) return { body: source, metadata: {} };
  const match = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(source);
  if (!match || match[1] === undefined) throw new Error('unterminated YAML front matter');
  if (Buffer.byteLength(match[1], 'utf8') > 16_384) throw new Error('front matter exceeds 16 KiB');
  const document = parseDocument(match[1], { uniqueKeys: true, strict: true });
  if (document.errors.length || document.warnings.length) throw new Error('invalid YAML front matter');
  const value: unknown = document.toJS({ maxAliasCount: 0 });
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('front matter must be a mapping');
  const metadata: Metadata = {};
  for (const [key, field] of Object.entries(value)) {
    if (!supported.some((name) => name === key)) throw new Error(`unsupported front matter field: ${key}`);
    if (typeof field !== 'string' || field.trim() === '' || field.length > 1000) {
      throw new Error(`front matter ${key} must be a nonempty string of at most 1000 characters`);
    }
    metadata[key as keyof Metadata] = key === 'language' ? documentLanguage(field, 'front matter language') : field;
  }
  return { body: source.slice(match[0].length), metadata };
}
