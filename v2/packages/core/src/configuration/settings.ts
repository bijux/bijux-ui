import { lstat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parse } from 'smol-toml';
import { parseTree, type Node, type ParseError } from 'jsonc-parser';
import { configuredNavigation, type ConfiguredNavigation } from './navigation.js';
import { admitLegacyConfiguration, type LegacySource } from './legacy-admission.js';
import { siteIdentity, type SiteIdentity } from './identity.js';
import { documentLanguage, interfaceLanguage } from './language.js';
import { publicationScope, type PublicationScope } from './scope.js';
import { configuredRedirects, type ConfiguredRedirect } from './redirects.js';
import { readSourceFile } from '../io/source-file.js';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function parseJson(text: string): unknown {
  const errors: ParseError[] = [];
  const tree = parseTree(text, errors, { disallowComments: true, allowTrailingComma: false });
  if (!tree || errors.length) throw new Error('package.json must be valid JSON');
  const check = (node: Node): void => {
    if (node.type === 'object') {
      const keys = new Set<string>();
      for (const property of node.children ?? []) {
        const key: unknown = property.children?.[0]?.value;
        if (typeof key !== 'string') throw new Error('invalid package.json property');
        if (keys.has(key)) throw new Error(`duplicate package.json key: ${key}`);
        keys.add(key);
      }
    }
    node.children?.forEach(check);
  };
  check(tree);
  return JSON.parse(text) as unknown;
}

async function manifest(project: string, name: string): Promise<unknown | undefined> {
  const file = resolve(project, name);
  let size: number;
  try {
    const info = await lstat(file);
    if (!info.isFile()) throw new Error(`${name} must be a regular file`);
    if (info.size > 1_048_576) throw new Error(`${name} exceeds the 1 MiB manifest limit`);
    size = info.size;
  } catch (error: unknown) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined;
    throw error;
  }
  const bytes = await readSourceFile(file, size);
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); }
  catch { throw new Error(`invalid manifest UTF-8: ${name}`); }
  return name === 'package.json' ? parseJson(text) : parse(text);
}

function lookup(root: unknown, path: string[], label: string): unknown | undefined {
  let value = root;
  for (const part of path) {
    if (value === undefined) return undefined;
    if (!isRecord(value)) throw new Error(`${label}: ${part} parent must be an object`);
    value = value[part];
  }
  return value;
}

export interface SiteSettings {
  title: string;
  language: string;
  titleLanguage: string;
  source: string;
  basePath: string;
  navigation: ConfiguredNavigation[];
  identity: SiteIdentity;
  scope: PublicationScope;
  redirects: ConfiguredRedirect[];
  legacySources: LegacySource[];
}

/** Read one unambiguous declarative documentation authority without executing it. */
export async function siteSettings(project: string): Promise<SiteSettings> {
  const legacyFiles: string[] = [];
  for (const name of ['mkdocs.yml', 'mkdocs.yaml']) {
    try {
      await lstat(resolve(project, name));
      legacyFiles.push(name);
    } catch (error: unknown) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') continue;
      throw error;
    }
  }
  const candidates = [
    { file: 'package.json', paths: [['bijux', 'docs']] },
    { file: 'pyproject.toml', paths: [['tool', 'bijux', 'docs']] },
    { file: 'Cargo.toml', paths: [['workspace', 'metadata', 'bijux', 'docs'], ['package', 'metadata', 'bijux', 'docs']] },
    { file: 'bijux.toml', paths: [['docs']] },
  ];
  const found: { label: string; value: unknown }[] = [];
  for (const candidate of candidates) {
    const data = await manifest(project, candidate.file);
    if (data === undefined) continue;
    for (const path of candidate.paths) {
      const label = `${candidate.file}:${path.join('.')}`;
      const value = lookup(data, path, label);
      if (value !== undefined) found.push({ label, value });
    }
  }
  if (found.length > 1) throw new Error(`multiple documentation authorities: ${found.map((item) => item.label).join(', ')}`);
  const authority = found[0];
  if (authority === undefined) {
    if (legacyFiles.length) throw new Error(`MkDocs configuration ${legacyFiles[0]} is not supported; an explicit migration mapping is required`);
    return { title: 'Documentation', language: interfaceLanguage, titleLanguage: interfaceLanguage, source: 'docs', basePath: '/', navigation: [], identity: {}, scope: { exclude: [] }, redirects: [], legacySources: [] };
  }
  if (!isRecord(authority.value)) throw new Error(`${authority.label} must be an object`);
  const unsupported = Object.keys(authority.value).filter((key) => key !== 'title' && key !== 'language' && key !== 'source' && key !== 'base_path' && key !== 'navigation' && key !== 'identity' && key !== 'scope' && key !== 'redirects' && key !== 'legacy');
  if (unsupported.length) throw new Error(`unsupported ${authority.label} fields: ${unsupported.join(', ')}`);
  const language = authority.value.language === undefined ? interfaceLanguage : documentLanguage(authority.value.language, `${authority.label}.language`);
  const titleLanguage = authority.value.title === undefined ? interfaceLanguage : language;
  const title = authority.value.title === undefined ? 'Documentation' : authority.value.title;
  if (typeof title !== 'string' || title.trim() === '' || title.length > 200) {
    throw new Error(`${authority.label}.title must be a nonempty string of at most 200 characters`);
  }
  const source = authority.value.source === undefined ? 'docs' : authority.value.source;
  if (typeof source !== 'string' || source.length > 1024 || source.includes('\\')
      || source.split('/').some((part) => part === '' || part === '.' || part === '..' || part.includes(':'))) {
    throw new Error(`${authority.label}.source must be a relative directory without traversal`);
  }
  const basePath = authority.value.base_path === undefined ? '/' : authority.value.base_path;
  if (typeof basePath !== 'string' || basePath.length > 1024 || !/^\/(?:[A-Za-z0-9._~-]+\/)*$/.test(basePath)
      || basePath.split('/').some((part) => part === '.' || part === '..')) {
    throw new Error(`${authority.label}.base_path must be an absolute directory URL without traversal`);
  }
  const navigation = authority.value.navigation === undefined ? [] : configuredNavigation(authority.value.navigation, `${authority.label}.navigation`);
  const identity = siteIdentity(authority.value.identity, basePath, `${authority.label}.identity`);
  const scope = publicationScope(authority.value.scope, `${authority.label}.scope`);
  const redirects = configuredRedirects(authority.value.redirects, `${authority.label}.redirects`);
  if (legacyFiles.length && authority.value.legacy === undefined) throw new Error(`MkDocs configuration ${legacyFiles[0]} is not supported; an explicit migration mapping is required`);
  if (authority.value.legacy !== undefined && (legacyFiles.length !== 1 || legacyFiles[0] !== 'mkdocs.yml')) throw new Error('legacy mapping requires exactly mkdocs.yml');
  const legacySources = authority.value.legacy === undefined ? [] : await admitLegacyConfiguration(project, authority.value.legacy, { title, source, basePath, navigation, identity, scope, redirects });
  return { title, language, titleLanguage, source, basePath, navigation, identity, scope, redirects, legacySources };
}
