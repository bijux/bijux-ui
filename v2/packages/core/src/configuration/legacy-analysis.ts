import { createHash } from 'node:crypto';
import { lstat, readFile, realpath } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { isAlias, isMap, isScalar, isSeq, parseDocument } from 'yaml';
import type { Node } from 'yaml';
import { extractLegacyNavigationIntent, nativeNavigationIntent, type LegacyNavigationIntent } from './legacy-navigation.js';
import type { ConfiguredNavigation } from './navigation.js';
import { legacyExclusions, type PublicationScope } from './scope.js';
import { configuredRedirects, type ConfiguredRedirect } from './redirects.js';

export type Value = null | boolean | number | string | Value[] | { [key: string]: Value };
interface Source { path: string; sha256: string }
export interface LegacySourceObservation { path: string; sha256: string | null }
export class LegacyAnalysisError extends Error {
  constructor(message: string, readonly sources: LegacySourceObservation[], cause: unknown) {
    super(message, { cause });
    this.name = 'LegacyAnalysisError';
  }
}
interface Field { path: string; origin: string; status: 'mapped' | 'pending'; value: Value }
export interface LegacyAnalysis {
  schema: 1;
  sources: Source[];
  fields: Field[];
  proposal: { title?: string; source?: string; navigation?: ConfiguredNavigation[]; scope?: PublicationScope; redirects?: ConfiguredRedirect[] };
  proposalIssues: { path: string; message: string }[];
  navigationIntent: LegacyNavigationIntent;
  ready: false;
}

const descriptors = new Set([
  'tag:yaml.org,2002:python/name:pymdownx.superfences.fence_code_format',
  'tag:yaml.org,2002:python/name:material.extensions.emoji.twemoji',
  'tag:yaml.org,2002:python/name:material.extensions.emoji.to_svg',
]);
const object = (value: Value): value is { [key: string]: Value } =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
// PyYAML and the YAML 1.1 schema disagree on some implicit scalars, such as
// `y`, `08` and `1e3`. Retain PyYAML's string interpretation for those forms.
const pyBoolean = /^(?:yes|Yes|YES|no|No|NO|true|True|TRUE|false|False|FALSE|on|On|ON|off|Off|OFF)$/;
const pyInteger = /^[-+]?(?:0b[0-1_]+|0[0-7_]+|0|[1-9][0-9_]*|0x[0-9a-fA-F_]+|[1-9][0-9_]*(?::[0-5]?[0-9])+)$/;
const pyFloat = /^(?:[-+]?[0-9][0-9_]*\.[0-9_]*(?:[eE][-+][0-9]+)?|[-+]?\.[0-9][0-9_]*(?:[eE][-+][0-9]+)?|[-+]?[0-9][0-9_]*(?::[0-5]?[0-9])+\.[0-9_]*|[-+]?\.(?:inf|Inf|INF)|\.(?:nan|NaN|NAN))$/;

function readNode(node: Node | null, depth = 0): Value {
  if (depth > 50) throw new Error('configuration exceeds maximum nesting');
  if (node === null) return null;
  if (isAlias(node)) throw new Error('YAML aliases are not admitted');
  const tag = node.tag;
  if (tag && tag !== '!ENV' && !descriptors.has(tag)) throw new Error(`unsupported YAML tag: ${tag}`);
  if (tag && descriptors.has(tag)) return { '$descriptor': tag };
  if (tag === '!ENV') {
    if (isScalar(node) && typeof node.value === 'string') return { '$environment': [node.value] };
    if (isSeq(node) && node.items.length > 0 && node.items.length <= 2 && node.items.every((item) => isScalar(item) && typeof item.value === 'string')) {
      return { '$environment': node.items.map((item) => isScalar(item) ? String(item.value) : '') };
    }
    throw new Error('unsupported environment descriptor');
  }
  if (isScalar(node)) {
    const value: unknown = node.value;
    if (node.type === 'PLAIN' && typeof node.source === 'string') {
      const scalar = node.source;
      if (typeof value === 'boolean' && !pyBoolean.test(scalar)) return scalar;
      if (typeof value === 'number' && !pyInteger.test(scalar) && !pyFloat.test(scalar)) return scalar;
      if (typeof value === 'string' && (pyBoolean.test(scalar) || pyInteger.test(scalar) || pyFloat.test(scalar))) throw new Error('unsupported YAML scalar resolution');
    }
    if (typeof value === 'number' && Number.isInteger(value) && !Number.isSafeInteger(value)) throw new Error('unsupported YAML integer precision');
    if (value === null || typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) return value;
    throw new Error('unsupported configuration scalar');
  }
  if (isSeq(node)) return node.items.map((item) => readNode(item as Node | null, depth + 1));
  if (isMap(node)) {
    const result: { [key: string]: Value } = Object.create(null) as { [key: string]: Value };
    for (const pair of node.items) {
      if (!isScalar(pair.key) || pair.key.tag || typeof pair.key.value !== 'string' || ['__proto__', 'constructor', 'prototype', '$descriptor', '$environment'].includes(pair.key.value)) {
        throw new Error('configuration keys must be safe strings');
      }
      result[pair.key.value] = readNode(pair.value as Node | null, depth + 1);
    }
    return result;
  }
  throw new Error('unsupported YAML node');
}

/** Analyze inherited MkDocs configuration as inert data; never execute its hooks or tags. */
export async function analyzeLegacyConfiguration(project: string): Promise<LegacyAnalysis> {
  const root = await realpath(project);
  const seen = new Set<string>();
  const sources: Source[] = [];
  const observed = new Map<string, string | null>();
  const fields = new Map<string, Field>();
  const load = async (file: string, depth: number): Promise<void> => {
    if (depth > 10) throw new Error('configuration inheritance exceeds maximum depth');
    const requested = relative(root, file);
    if (!requested || isAbsolute(requested) || requested === '..' || requested.startsWith(`..${sep}`)) throw new Error('configuration must be a regular path inside the project without symlinks');
    if (!observed.has(requested)) observed.set(requested, null);
    const actual = await realpath(file);
    const path = relative(root, actual);
    if (!path || isAbsolute(path) || path === '..' || path.startsWith(`..${sep}`) || actual !== file) throw new Error('configuration must be a regular path inside the project without symlinks');
    if (seen.has(actual)) throw new Error('configuration inheritance contains a cycle');
    seen.add(actual);
    const info = await lstat(actual);
    if (!info.isFile() || info.size > 1_048_576) throw new Error('configuration must be a regular file of at most 1 MiB');
    const bytes = await readFile(actual);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    observed.set(path, sha256);
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    // MkDocs uses PyYAML's YAML 1.1 scalar resolution, including yes/no and octal values.
    const document = parseDocument(text, { schema: 'yaml-1.1', uniqueKeys: true, strict: true });
    if (document.errors.length) throw new Error(`invalid YAML in ${path}`);
    const value = readNode(document.contents as Node | null);
    if (!object(value)) throw new Error(`configuration ${path} must be a mapping`);
    const parent = value.INHERIT;
    if (parent !== undefined) {
      if (typeof parent !== 'string' || isAbsolute(parent) || parent.includes('\\')) throw new Error(`invalid inheritance path in ${path}`);
      await load(resolve(actual, '..', parent), depth + 1);
    }
    sources.push({ path, sha256 });
    const record = (value: Value, key: string): void => {
      if (object(value) && !('$descriptor' in value) && !('$environment' in value)) {
        if (Object.keys(value).length) {
          fields.delete(key);
          for (const [name, child] of Object.entries(value)) record(child, `${key}/${name.replaceAll('~', '~0').replaceAll('/', '~1')}`);
          return;
        }
        if ([...fields.keys()].some((existing) => existing.startsWith(`${key}/`))) return;
      }
      for (const old of fields.keys()) if (old === key || old.startsWith(`${key}/`)) fields.delete(old);
      fields.set(key, { path: key, origin: path, status: 'pending', value });
    };
    for (const [key, child] of Object.entries(value)) {
      if (key === 'INHERIT') continue;
      record(child, `/${key.replaceAll('~', '~0').replaceAll('/', '~1')}`);
    }
  };
  try { await load(resolve(root, 'mkdocs.yml'), 0); }
  catch (error: unknown) {
    throw new LegacyAnalysisError(error instanceof Error ? error.message : String(error), [...observed].map(([path, sha256]) => ({ path, sha256 })), error);
  }
  const proposal: LegacyAnalysis['proposal'] = {};
  const title = fields.get('/site_name');
  if (title && typeof title.value === 'string' && title.value.trim() && title.value.length <= 200) { proposal.title = title.value; title.status = 'mapped'; }
  const source = fields.get('/docs_dir');
  if (source && typeof source.value === 'string' && /^[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/.test(source.value)) { proposal.source = source.value; source.status = 'mapped'; }
  const navigationIntent = extractLegacyNavigationIntent(fields.get('/nav'), fields.get('/plugins'));
  const proposalIssues: LegacyAnalysis['proposalIssues'] = [];
  for (const key of ['/nav', '/plugins']) {
    if (!fields.has(key)) {
      const descendant = [...fields.values()].find((field) => field.path.startsWith(`${key}/`));
      if (descendant) navigationIntent.diagnostics.push({ origin: descendant.origin, path: key, message: `${key.slice(1)} configuration is not an ordered sequence` });
    }
  }
  if (navigationIntent.navigation && !navigationIntent.diagnostics.some((issue) => issue.path === '/nav' || issue.path.startsWith('/nav/'))) {
    try { proposal.navigation = nativeNavigationIntent(navigationIntent.navigation.entries); }
    catch (error: unknown) { proposalIssues.push({ path: '/nav', message: error instanceof Error ? error.message : String(error) }); }
  }
  const excluded = fields.get('/exclude_docs');
  if (excluded) {
    try { proposal.scope = { exclude: legacyExclusions(excluded.value) }; }
    catch (error: unknown) { proposalIssues.push({ path: '/exclude_docs', message: error instanceof Error ? error.message : String(error) }); }
  }
  if (navigationIntent.redirects && !navigationIntent.diagnostics.some((issue) => issue.path.startsWith('/plugins/'))) {
    try { proposal.redirects = configuredRedirects(navigationIntent.redirects.entries.map((item) => ({ from: item.source, to: item.destination })), 'legacy redirects'); }
    catch (error: unknown) { proposalIssues.push({ path: '/plugins/redirects', message: error instanceof Error ? error.message : String(error) }); }
  }
  return { schema: 1, sources, fields: [...fields.values()].sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0), proposal, proposalIssues, navigationIntent, ready: false };
}
