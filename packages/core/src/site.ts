import { createHash } from 'node:crypto';
import { lstat, mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { renderMarkdown } from './markdown.js';
import { checkPageLinks } from './links.js';

const digest = (content: string): string => createHash('sha256').update(content).digest('hex');

function contains(root: string, child: string): boolean {
  const path = relative(root, child);
  return path !== '' && !isAbsolute(path) && path !== '..' && !path.startsWith(`..${sep}`);
}

async function source(project: string): Promise<string> {
  const root = await realpath(project);
  const file = resolve(root, 'docs/index.md');
  const resolved = await realpath(file);
  if (!contains(root, resolved) || !(await lstat(file)).isFile()) {
    throw new Error('docs/index.md must be a regular file inside the project');
  }
  return readFile(resolved, 'utf8');
}

function page(markdown: string): string {
  return `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Documentation</title></head><body><main>\n${renderMarkdown(markdown)}</main></body></html>\n`;
}

async function destination(project: string, output: string): Promise<string> {
  const root = await realpath(project);
  const artifacts = resolve(root, 'artifacts');
  await mkdir(artifacts, { recursive: true });
  const actualArtifacts = await realpath(artifacts);
  if (actualArtifacts !== artifacts) throw new Error('artifacts must not be a symlink');
  const target = resolve(root, output);
  const parent = await realpath(dirname(target));
  if (!contains(artifacts, target) || parent !== dirname(target) || (parent !== artifacts && !contains(artifacts, parent))) {
    throw new Error('output must be inside the project artifacts directory');
  }
  return target;
}

/** Build a new site without replacing an existing output directory. */
export async function buildSite(project: string, output: string): Promise<void> {
  const input = await source(project);
  const target = await destination(project, output);
  await mkdir(target);
  const html = page(input);
  await writeFile(resolve(target, 'index.html'), html, { flag: 'wx' });
  await writeFile(resolve(target, 'build.json'), JSON.stringify({ source: digest(input), html: digest(html) }) + '\n', { flag: 'wx' });
}

/** Verify that the site was completed and matches the current source. */
export async function checkSite(project: string, output: string): Promise<void> {
  const input = await source(project);
  const target = await destination(project, output);
  if (!(await lstat(target)).isDirectory() || await realpath(target) !== target) throw new Error('site must be a real directory');
  for (const name of ['index.html', 'build.json']) {
    if (!(await lstat(resolve(target, name))).isFile()) throw new Error('site files must be regular files');
  }
  const html = await readFile(resolve(target, 'index.html'), 'utf8');
  const receipt: unknown = JSON.parse(await readFile(resolve(target, 'build.json'), 'utf8'));
  const expected = { source: digest(input), html: digest(page(input)) };
  if (typeof receipt !== 'object' || receipt === null || !('source' in receipt) || !('html' in receipt)
      || receipt.source !== expected.source || receipt.html !== expected.html || digest(html) !== expected.html) {
    throw new Error('site is incomplete, stale or modified');
  }
  checkPageLinks(html);
}
