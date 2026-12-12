import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, readFile, readdir, readlink, realpath } from 'node:fs/promises';
import { isAbsolute, posix, relative, resolve, sep } from 'node:path';
import { siteSettings } from '../configuration/settings.js';
import { renderSiteMarkdown, siteMarkdownDiagnostics } from '../rendering/markdown.js';
import { parseSiteDocument } from './front-matter.js';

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
}

export interface ProjectInspection {
  schema: 1;
  source: string;
  configuration: InspectedInput[];
  inputs: InspectedInput[];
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
  const configuration: InspectedInput[] = [];
  const diagnostics: InspectionDiagnostic[] = [];
  let entriesSeen = 0;
  let limitReported = false;
  const report = (code: string, path: string, error: unknown, line: number | null = null): void => {
    diagnostics.push({ code, path, line, message: message(error) });
  };
  for (const name of ['Cargo.toml', 'bijux.toml', 'mkdocs.shared.yml', 'mkdocs.yaml', 'mkdocs.yml', 'package.json', 'pyproject.toml']) {
    const path = resolve(root, name);
    let info;
    try { info = await lstat(path); } catch (error: unknown) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') continue;
      throw error;
    }
    if (!info.isFile()) {
      configuration.push({ path: name, kind: 'unresolved', bytes: info.size, sha256: null });
      report('CONFIG_UNSUPPORTED', name, 'configuration is not a regular file');
      continue;
    }
    configuration.push({ path: name, kind: 'configuration', bytes: info.size, sha256: await digest(path) });
    if (name === 'mkdocs.shared.yml') report('CONFIG_UNSUPPORTED', name, 'inherited MkDocs configuration is not mapped');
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
        inputs.push({ path: name, kind: 'symlink', bytes: Buffer.byteLength(target), sha256: createHash('sha256').update(target).digest('hex') });
        report('SOURCE_SYMLINK', name, 'symbolic links are not admitted');
      } else if (entry.isDirectory()) {
        await walk(file, name, depth + 1);
      } else if (entry.isFile()) {
        let info;
        let sha256: string;
        try { info = await lstat(file); sha256 = await digest(file); }
        catch (error) {
          inputs.push({ path: name, kind: 'unresolved', bytes: 0, sha256: null });
          report('INPUT_UNREADABLE', name, error);
          continue;
        }
        const kind = /\.md$/i.test(name) ? 'document' : /\.(?:png|jpe?g|gif|webp|mp4|vtt)$/i.test(name) ? 'asset' : 'unresolved';
        inputs.push({ path: name, kind, bytes: info.size, sha256 });
        if (kind === 'unresolved') { report('INPUT_UNRESOLVED', name, 'input publication and handling are not established'); continue; }
        if (kind === 'asset') { report('ASSET_UNVERIFIED', name, 'asset admission and references require a full build'); continue; }
        if (info.size > 1_048_576) { report('DOCUMENT_SIZE_LIMIT', name, 'document exceeds 1 MiB'); continue; }
        let bytes: Buffer;
        try { bytes = await readFile(file); } catch (error) { report('INPUT_UNREADABLE', name, error); continue; }
        let content: string;
        try { content = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
        catch (error) { report('DOCUMENT_ENCODING', name, error); continue; }
        let body: string;
        try { body = parseSiteDocument(content).body; } catch (error) { report('DOCUMENT_METADATA', name, error, 1); continue; }
        const firstBodyLine = content.slice(0, content.length - body.length).split('\n').length;
        try {
          for (const issue of siteMarkdownDiagnostics(body)) {
            report('DOCUMENT_SYNTAX', name, issue.message, issue.line === null ? null : issue.line + firstBodyLine - 1);
          }
        } catch (error) { report('DOCUMENT_SYNTAX', name, error); }
        try { renderSiteMarkdown(body); } catch (error) { report('DOCUMENT_MARKUP', name, error); }
      } else {
        inputs.push({ path: name, kind: 'unresolved', bytes: 0, sha256: null });
        report('INPUT_UNRESOLVED', name, 'non-regular input is not admitted');
      }
    }
  };
  await walk(actual, '', 0);
  if (!inputs.some((input) => input.path === 'index.md' && input.kind === 'document')) {
    report('INDEX_MISSING', 'index.md', 'source must contain index.md');
  }
  const routes = new Map<string, string>();
  for (const input of inputs) {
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
  inputs.sort((a, b) => compare(a.path, b.path));
  diagnostics.sort((a, b) => compare(a.path, b.path) || compare(a.code, b.code) || compare(a.message, b.message));
  const fingerprint = createHash('sha256').update(JSON.stringify({ source, configuration, inputs })).digest('hex');
  return { schema: 1, source, configuration, inputs, diagnostics, fingerprint };
}
