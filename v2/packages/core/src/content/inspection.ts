import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, readFile, readdir, readlink, realpath } from 'node:fs/promises';
import { isAbsolute, posix, relative, resolve, sep } from 'node:path';
import { siteSettings } from '../configuration/settings.js';
import { analyzeLegacyConfiguration, LegacyAnalysisError } from '../configuration/legacy-analysis.js';
import type { NavigationItem } from '../configuration/legacy-navigation.js';
import { excludedByScope, legacyExclusions } from '../configuration/scope.js';
import { compileSiteDocument, DocumentMetadataError } from './compiler.js';
import { inventoryReferences, type InspectedReference } from './reference-inventory.js';
import { inventorySiteGraph, type InspectedSiteGraph } from './site-inventory.js';
import type { MarkdownBlock, MarkdownHeading, MarkdownReference } from '../rendering/markdown.js';
import type { Metadata } from './front-matter.js';

export interface InspectionDiagnostic {
  code: string;
  path: string;
  line: number | null;
  message: string;
}

export interface InspectedInput {
  path: string;
  kind: 'configuration' | 'document' | 'asset' | 'unresolved' | 'symlink';
  bytes: number;
  sha256: string | null;
  scope?: 'legacy-excluded' | 'unresolved';
}

export interface InspectedNavigationTarget {
  destination: string;
  origin: string;
  status: 'found' | 'missing' | 'excluded' | 'external' | 'unresolved';
}

export interface InspectedRedirect {
  source: string;
  destination: string;
  origin: string;
  status: 'found' | 'missing' | 'excluded' | 'unresolved' | 'collision';
}

export interface InspectedDocument {
  path: string;
  metadata: Metadata;
  headings: MarkdownHeading[];
  references: MarkdownReference[];
  blocks: MarkdownBlock[];
}

export interface ProjectInspection {
  schema: 1;
  source: string;
  configuration: InspectedInput[];
  inputs: InspectedInput[];
  documents: InspectedDocument[];
  references: InspectedReference[];
  navigationTree: NavigationItem[];
  graph: InspectedSiteGraph;
  navigation: InspectedNavigationTarget[];
  redirects: InspectedRedirect[];
  diagnostics: InspectionDiagnostic[];
  fingerprint: string;
}

const compare = (left: string, right: string): number => left < right ? -1 : left > right ? 1 : 0;
const message = (error: unknown): string => error instanceof Error ? error.message : String(error);

async function digest(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

/** Inspect without creating site output. This is a diagnostic, not a successful build. */
export async function inspectProject(project: string, source = 'docs'): Promise<ProjectInspection> {
  if (!source || isAbsolute(source) || source.includes('\\') || source.split('/').some((part) => !part || part === '.' || part === '..')) {
    throw new Error('inspection source must be a relative directory without traversal');
  }
  const root = await realpath(project);
  const requested = resolve(root, source);
  const actual = await realpath(requested);
  const rel = relative(root, actual);
  if (!rel || isAbsolute(rel) || rel === '..' || rel.startsWith(`..${sep}`) || !(await lstat(requested)).isDirectory()) {
    throw new Error('inspection source must be a real directory inside the project');
  }
  const inputs: InspectedInput[] = [];
  const documents: InspectedDocument[] = [];
  const configuration: InspectedInput[] = [];
  const diagnostics: InspectionDiagnostic[] = [];
  let entriesSeen = 0;
  let limitReported = false;
  const report = (code: string, path: string, error: unknown, line: number | null = null): void => {
    diagnostics.push({ code, path, line, message: message(error) });
  };
  let exclusions: string[] | undefined;
  let legacySources = new Map<string, string | null>();
  let navigationValue: NavigationItem[] | undefined;
  let navigationOrigin = '';
  let redirectIntent: { origin: string; entries: { source: string; destination: string }[] } | null = null;
  try {
    const legacy = await analyzeLegacyConfiguration(root);
    legacySources = new Map(legacy.sources.map((item) => [item.path, item.sha256]));
    const legacySource = legacy.fields.find((item) => item.path === '/docs_dir')?.value ?? 'docs';
    if (legacySource !== source) throw new Error('requested source does not match legacy docs_dir');
    const nav = legacy.navigationIntent.navigation;
    if (nav) { navigationValue = nav.entries; navigationOrigin = nav.origin; }
    redirectIntent = legacy.navigationIntent.redirects;
    for (const issue of legacy.navigationIntent.diagnostics) {
      report('LEGACY_INTENT_UNRESOLVED', issue.origin, `${issue.path}: ${issue.message}`);
    }
    const field = legacy.fields.find((item) => item.path === '/exclude_docs');
    try { exclusions = legacyExclusions(field?.value); }
    catch (error: unknown) { report('EXCLUDE_PATTERN_UNSUPPORTED', field?.origin ?? '.', error); }
  } catch (error: unknown) {
    let configExists = true;
    try { await lstat(resolve(root, 'mkdocs.yml')); } catch (statError: unknown) {
      if (statError instanceof Error && 'code' in statError && statError.code === 'ENOENT') configExists = false;
      else throw statError;
    }
    if (configExists) {
      if (error instanceof LegacyAnalysisError) legacySources = new Map(error.sources.map((item) => [item.path, item.sha256]));
      report('LEGACY_SCOPE_UNAVAILABLE', '.', error);
    }
  }
  report('PUBLICATION_SCOPE_UNRESOLVED', '.', 'complete publication scope has not been established');
  const scope = (path: string): 'legacy-excluded' | 'unresolved' => {
    return excludedByScope(exclusions ?? [], path) ? 'legacy-excluded' : 'unresolved';
  };
  let legacyChanged = false;
  const configNames = [...new Set(['Cargo.toml', 'bijux.toml', 'mkdocs.shared.yml', 'mkdocs.yaml', 'mkdocs.yml', 'package.json', 'pyproject.toml', ...legacySources.keys()])].sort(compare);
  for (const name of configNames) {
    const path = resolve(root, name);
    let info;
    try {
      if (await realpath(path) !== path) {
        configuration.push({ path: name, kind: 'unresolved', bytes: 0, sha256: null });
        report('CONFIG_UNSUPPORTED', name, 'configuration path contains a symbolic link');
        if (legacySources.get(name)) legacyChanged = true;
        continue;
      }
      info = await lstat(path);
    } catch (error: unknown) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
        if (legacySources.has(name)) {
          configuration.push({ path: name, kind: 'unresolved', bytes: 0, sha256: null });
          if (legacySources.get(name)) {
            report('CONFIG_CHANGED', name, 'inherited configuration disappeared during inspection');
            legacyChanged = true;
          } else report('CONFIG_UNREADABLE', name, 'inherited configuration is unavailable');
        }
        continue;
      }
      throw error;
    }
    if (!info.isFile()) {
      configuration.push({ path: name, kind: 'unresolved', bytes: info.size, sha256: null });
      report('CONFIG_UNSUPPORTED', name, 'configuration is not a regular file');
      if (legacySources.has(name)) legacyChanged = true;
      continue;
    }
    let sha256: string;
    try { sha256 = await digest(path); }
    catch (error: unknown) {
      configuration.push({ path: name, kind: 'unresolved', bytes: info.size, sha256: null });
      report('CONFIG_UNREADABLE', name, error);
      if (legacySources.has(name)) legacyChanged = true;
      continue;
    }
    configuration.push({ path: name, kind: 'configuration', bytes: info.size, sha256 });
    if (legacySources.has(name) && legacySources.get(name) !== sha256) {
      report('CONFIG_CHANGED', name, 'inherited configuration changed during inspection');
      legacyChanged = true;
    }
    if (name === 'mkdocs.shared.yml') report('CONFIG_UNSUPPORTED', name, 'inherited MkDocs configuration is not mapped');
  }
  if (legacyChanged) {
    exclusions = undefined;
    navigationValue = undefined;
    redirectIntent = null;
    report('LEGACY_SCOPE_UNAVAILABLE', '.', 'inherited configuration changed during inspection');
  }
  try { await siteSettings(root); } catch (error) { report('CONFIG_UNSUPPORTED', '.', error); }
  const walk = async (directory: string, prefix: string, depth: number): Promise<void> => {
    if (depth > 40) { report('TREE_DEPTH_LIMIT', prefix, 'directory exceeds inspection depth'); return; }
    let entries;
    try { entries = await readdir(directory, { withFileTypes: true }); }
    catch (error) { report('DIRECTORY_UNREADABLE', prefix || '.', error); return; }
    entries.sort((a, b) => compare(a.name, b.name));
    for (const entry of entries) {
      entriesSeen += 1;
      if (entriesSeen > 20_000) {
        if (!limitReported) report('TREE_ENTRY_LIMIT', prefix || '.', 'inspection stopped at 20,000 entries; inventory is incomplete');
        limitReported = true;
        return;
      }
      const name = prefix ? `${prefix}/${entry.name}` : entry.name;
      const file = resolve(directory, entry.name);
      if (entry.isSymbolicLink()) {
        let target: string;
        try { target = await readlink(file); } catch (error) {
          inputs.push({ path: name, kind: 'symlink', bytes: 0, sha256: null });
          report('INPUT_UNREADABLE', name, error);
          continue;
        }
        inputs.push({ path: name, kind: 'symlink', bytes: Buffer.byteLength(target), sha256: createHash('sha256').update(target).digest('hex'), scope: scope(name) });
        report('SOURCE_SYMLINK', name, 'symbolic links are not admitted');
      } else if (entry.isDirectory()) {
        await walk(file, name, depth + 1);
      } else if (entry.isFile()) {
        let info;
        let sha256: string;
        let documentBytes: Buffer | undefined;
        const kind = /\.md$/i.test(name) ? 'document' : /\.(?:png|jpe?g|gif|webp|mp4|vtt)$/i.test(name) ? 'asset' : 'unresolved';
        try {
          info = await lstat(file);
          if (!info.isFile()) throw new Error('input changed during inspection');
          if (kind === 'document' && info.size <= 1_048_576) {
            documentBytes = await readFile(file);
            if (documentBytes.length !== info.size) throw new Error('document changed during inspection');
            sha256 = createHash('sha256').update(documentBytes).digest('hex');
          } else sha256 = await digest(file);
        }
        catch (error) {
          inputs.push({ path: name, kind: 'unresolved', bytes: 0, sha256: null });
          report('INPUT_UNREADABLE', name, error);
          continue;
        }
        inputs.push({ path: name, kind, bytes: info.size, sha256, scope: scope(name) });
        if (scope(name) === 'legacy-excluded') continue;
        if (kind === 'unresolved') { report('INPUT_UNRESOLVED', name, 'input publication and handling are not established'); continue; }
        if (kind === 'asset') { report('ASSET_UNVERIFIED', name, 'asset admission and references require a full build'); continue; }
        if (info.size > 1_048_576) { report('DOCUMENT_SIZE_LIMIT', name, 'document exceeds 1 MiB'); continue; }
        if (!documentBytes) { report('INPUT_UNREADABLE', name, 'document bytes were not captured'); continue; }
        let content: string;
        try { content = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(documentBytes); }
        catch (error) { report('DOCUMENT_ENCODING', name, error); continue; }
        let document;
        try { document = compileSiteDocument(content); } catch (error) {
          report(error instanceof DocumentMetadataError ? 'DOCUMENT_METADATA' : 'DOCUMENT_SYNTAX', name, error, error instanceof DocumentMetadataError ? 1 : null);
          continue;
        }
        const offset = document.firstBodyLine - 1;
        documents.push({
          path: name,
          metadata: document.metadata,
          headings: document.headings.map((item) => ({ ...item, line: item.line === null ? null : item.line + offset })),
          references: document.references.map((item) => ({ ...item, line: item.line === null ? null : item.line + offset })),
          blocks: document.blocks.map((item) => ({ ...item, line: item.line + offset, endLine: item.endLine + offset })),
        });
        try {
          for (const issue of document.diagnostics) {
            report('DOCUMENT_SYNTAX', name, issue.message, issue.line === null ? null : issue.line + document.firstBodyLine - 1);
          }
        } catch (error) { report('DOCUMENT_SYNTAX', name, error); }
        if (document.markupError) report('DOCUMENT_MARKUP', name, document.markupError);
      } else {
        inputs.push({ path: name, kind: 'unresolved', bytes: 0, sha256: null });
        report('INPUT_UNRESOLVED', name, 'non-regular input is not admitted');
      }
    }
  };
  await walk(actual, '', 0);
  for (const item of configuration) {
    if (item.kind !== 'configuration' || item.sha256 === null) continue;
    const file = resolve(root, item.path);
    try {
      if (await realpath(file) !== file || !(await lstat(file)).isFile() || await digest(file) !== item.sha256) {
        throw new Error('configuration changed');
      }
    } catch {
      throw new Error(`configuration changed during inspection: ${item.path}`);
    }
  }
  if (!inputs.some((input) => input.path === 'index.md' && input.kind === 'document')) {
    report('INDEX_MISSING', 'index.md', 'source must contain index.md');
  }
  const routes = new Map<string, string>();
  for (const input of inputs) {
    if (input.scope === 'legacy-excluded') continue;
    const parts = input.path.split('/');
    if (parts.some((part) => part.startsWith('.'))) report('HIDDEN_INPUT', input.path, 'hidden content is excluded by the current builder');
    if (input.kind !== 'document') continue;
    if (parts.slice(0, -1).some((part) => !/^[A-Za-z0-9_-]+$/.test(part)) || !/^[A-Za-z0-9_-]+\.md$/.test(parts[parts.length - 1] ?? '')) {
      report('DOCUMENT_PATH_UNSUPPORTED', input.path, 'document path is not admitted by the current builder');
    }
    const stem = input.path.slice(0, -3);
    const route = posix.basename(stem) === 'index' ? posix.dirname(stem) : stem;
    const output = (route === '.' ? 'index.html' : `${route}/index.html`).toLowerCase();
    const previous = routes.get(output);
    if (previous) report('DOCUMENT_ROUTE_COLLISION', input.path, `output conflicts with ${previous}`);
    else routes.set(output, input.path);
  }
  const navigation: InspectedNavigationTarget[] = [];
  const navDestinations: string[] = [];
  const visitNav = (items: NavigationItem[]): void => {
    for (const item of items) {
      if (item.kind === 'page') navDestinations.push(item.destination);
      else visitNav(item.children);
    }
  };
  if (navigationValue !== undefined) visitNav(navigationValue);
  for (const destination of navDestinations) {
    let status: InspectedNavigationTarget['status'];
    if (/^https?:\/\//i.test(destination)) status = 'external';
    else if (/^[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*\.md(?:#[A-Za-z0-9_.-]+)?$/.test(destination)
        && !destination.split(/[\/#]/).some((part) => part === '.' || part === '..')) {
      const sourcePath = destination.split('#')[0];
      const match = inputs.find((item) => item.path === sourcePath && item.kind === 'document');
      status = match === undefined ? 'missing' : match.scope === 'legacy-excluded' ? 'excluded' : 'found';
    } else status = 'unresolved';
    navigation.push({ destination, origin: navigationOrigin, status });
    if (status === 'missing' || status === 'excluded' || status === 'unresolved') {
      report(`NAVIGATION_${status.toUpperCase()}`, navigationOrigin || '.', `navigation destination ${destination} is ${status}`);
    }
  }
  const redirects: InspectedRedirect[] = [];
  const redirectRoutes = new Set<string>();
  const safeMarkdown = (value: string): boolean => /^[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*\.md$/.test(value)
    && !value.split('/').some((part) => part === '.' || part === '..');
  for (const entry of redirectIntent?.entries ?? []) {
    let status: InspectedRedirect['status'] = 'unresolved';
    if (safeMarkdown(entry.source) && safeMarkdown(entry.destination)) {
      const stem = entry.source.slice(0, -3);
      const route = (posix.basename(stem) === 'index' ? posix.dirname(stem) : stem);
      const output = (route === '.' ? 'index.html' : `${route}/index.html`).toLowerCase();
      const target = inputs.find((input) => input.path === entry.destination && input.kind === 'document');
      status = routes.has(output) || redirectRoutes.has(output) ? 'collision'
        : target === undefined ? 'missing' : target.scope === 'legacy-excluded' ? 'excluded' : 'found';
      redirectRoutes.add(output);
    }
    redirects.push({ ...entry, origin: redirectIntent!.origin, status });
    if (status !== 'found') report(`REDIRECT_${status.toUpperCase()}`, redirectIntent!.origin, `redirect ${entry.source} to ${entry.destination} is ${status}`);
  }
  inputs.sort((a, b) => compare(a.path, b.path));
  documents.sort((a, b) => compare(a.path, b.path));
  const references = inventoryReferences(documents, inputs);
  for (const reference of references) {
    if (reference.status === 'missing' || reference.status === 'excluded') {
      report(`REFERENCE_${reference.status.toUpperCase()}`, reference.source, `reference target ${reference.destination} is ${reference.status}`, reference.line);
    }
  }
  diagnostics.sort((a, b) => compare(a.path, b.path) || compare(a.code, b.code) || compare(a.message, b.message));
  const graph = inventorySiteGraph(inputs, documents, references, diagnostics);
  const fingerprint = createHash('sha256').update(JSON.stringify({ source, configuration, inputs })).digest('hex');
  return { schema: 1, source, configuration, inputs, documents, references, navigationTree: navigationValue ?? [], graph, navigation, redirects, diagnostics, fingerprint };
}
