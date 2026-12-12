import { lstat, readFile, readdir, realpath } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { posix } from 'node:path';

export interface DocumentSource {
  path: string;
  output: string;
  content: string;
}

function inside(root: string, child: string): boolean {
  const path = relative(root, child);
  return path !== '' && !isAbsolute(path) && path !== '..' && !path.startsWith(`..${sep}`);
}

/** Discover a bounded, deterministic Markdown tree without following symlinks. */
export async function discoverDocuments(project: string, directory: string): Promise<DocumentSource[]> {
  const root = await realpath(project);
  const source = resolve(root, directory);
  const actual = await realpath(source);
  if (!inside(root, actual) || !(await lstat(source)).isDirectory()) {
    throw new Error('source directory must be a real directory inside the project');
  }
  const artifacts = resolve(root, 'artifacts');
  if (actual === artifacts || inside(artifacts, actual)) throw new Error('source cannot be inside artifacts');
  const documents: DocumentSource[] = [];
  let total = 0;
  const walk = async (parent: string, prefix: string, depth: number): Promise<void> => {
    if (depth > 20) throw new Error('documentation tree exceeds maximum depth');
    const entries = await readdir(parent, { withFileTypes: true });
    entries.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const path = prefix ? `${prefix}/${entry.name}` : entry.name;
      const file = resolve(parent, entry.name);
      if (entry.isSymbolicLink()) throw new Error(`symlink in documentation source: ${path}`);
      if (entry.isDirectory()) {
        if (!/^[A-Za-z0-9_-]+$/.test(entry.name)) throw new Error(`unsupported documentation directory: ${path}`);
        await walk(file, path, depth + 1);
      } else if (entry.isFile() && entry.name.endsWith('.md')) {
        if (!/^[A-Za-z0-9_-]+\.md$/.test(entry.name)) throw new Error(`unsupported documentation filename: ${path}`);
        const info = await lstat(file);
        total += info.size;
        if (info.size > 1_048_576 || total > 20_971_520 || documents.length >= 1000) throw new Error('documentation source exceeds size or page limit');
        const stem = path.slice(0, -3);
        const route = posix.basename(stem) === 'index' ? posix.dirname(stem) : stem;
        const output = route === '.' ? 'index.html' : `${route}/index.html`;
        documents.push({ path, output, content: await readFile(file, 'utf8') });
      }
    }
  };
  await walk(actual, '', 0);
  if (!documents.some((document) => document.path === 'index.md')) throw new Error('source must contain index.md');
  const routes = new Set<string>();
  for (const document of documents) {
    const route = document.output.toLowerCase();
    if (routes.has(route)) throw new Error(`duplicate documentation route: ${document.output}`);
    routes.add(route);
  }
  return documents;
}
