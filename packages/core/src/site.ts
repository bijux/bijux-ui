import { createHash } from 'node:crypto';
import { lstat, mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { renderSiteMarkdown, validateSiteMarkdown } from './markdown.js';
import { checkPageLinks } from './links.js';
import { siteSettings } from './configuration.js';
import { parseSiteDocument, type Metadata } from './metadata.js';

const digest = (content: string): string => createHash('sha256').update(content).digest('hex');

function contains(root: string, child: string): boolean {
  const path = relative(root, child);
  return path !== '' && !isAbsolute(path) && path !== '..' && !path.startsWith(`..${sep}`);
}

async function source(project: string, directory: string): Promise<string> {
  const root = await realpath(project);
  const file = resolve(root, directory, 'index.md');
  const resolved = await realpath(file);
  if (!contains(root, resolved) || !(await lstat(file)).isFile()) {
    throw new Error('source index.md must be a regular file inside the project');
  }
  return readFile(resolved, 'utf8');
}

const escapeHtml = (value: string): string => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');

function page(markdown: string, title: string, metadata: Metadata): string {
  const safeTitle = escapeHtml(title);
  const pageTitle = escapeHtml(metadata.title ?? title);
  const fields = (['description', 'audience', 'type', 'status', 'owner', 'last_reviewed'] as const)
    .map((key) => metadata[key] === undefined ? '' : `<meta name="bijux:${key}" content="${escapeHtml(metadata[key])}">`).join('');
  return `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${pageTitle}</title>${fields}<link rel="stylesheet" href="theme.css"></head><body><a class="skip-link" href="#bijux-main-content">Skip to content</a><header class="site-header">${safeTitle}</header><main id="bijux-main-content" tabindex="-1">\n${renderSiteMarkdown(markdown)}</main></body></html>\n`;
}

const theme = (): Promise<string> => readFile(new URL('../styles/theme.css', import.meta.url), 'utf8');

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
  const settings = await siteSettings(project);
  const input = await source(project, settings.source);
  const document = parseSiteDocument(input);
  validateSiteMarkdown(document.body);
  const html = page(document.body, settings.title, document.metadata);
  checkPageLinks(html);
  const target = await destination(project, output);
  await mkdir(target);
  const css = await theme();
  await writeFile(resolve(target, 'index.html'), html, { flag: 'wx' });
  await writeFile(resolve(target, 'theme.css'), css, { flag: 'wx' });
  await writeFile(resolve(target, 'build.json'), JSON.stringify({ source: digest(input), config: digest(JSON.stringify(settings)), html: digest(html), css: digest(css) }) + '\n', { flag: 'wx' });
}

/** Verify that the site was completed and matches the current source. */
export async function checkSite(project: string, output: string): Promise<void> {
  const settings = await siteSettings(project);
  const input = await source(project, settings.source);
  const document = parseSiteDocument(input);
  validateSiteMarkdown(document.body);
  const target = await destination(project, output);
  if (!(await lstat(target)).isDirectory() || await realpath(target) !== target) throw new Error('site must be a real directory');
  for (const name of ['index.html', 'theme.css', 'build.json']) {
    if (!(await lstat(resolve(target, name))).isFile()) throw new Error('site files must be regular files');
  }
  const html = await readFile(resolve(target, 'index.html'), 'utf8');
  const css = await readFile(resolve(target, 'theme.css'), 'utf8');
  const receipt: unknown = JSON.parse(await readFile(resolve(target, 'build.json'), 'utf8'));
  const expected = { source: digest(input), config: digest(JSON.stringify(settings)), html: digest(page(document.body, settings.title, document.metadata)), css: digest(await theme()) };
  if (typeof receipt !== 'object' || receipt === null || !('source' in receipt) || !('config' in receipt) || !('html' in receipt) || !('css' in receipt)
      || receipt.source !== expected.source || receipt.config !== expected.config || receipt.html !== expected.html || receipt.css !== expected.css
      || digest(html) !== expected.html || digest(css) !== expected.css) {
    throw new Error('site is incomplete, stale or modified');
  }
  checkPageLinks(html);
}
