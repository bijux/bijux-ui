import { createHash } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve, sep, posix } from 'node:path';
import { resolveSiteLinks, type ResolvedReference } from './navigation/links.js';
import { discoverContent, type ExcludedSource } from './content/discovery.js';
import { siteSettings, type SiteSettings } from './configuration/settings.js';
import { interfaceLanguage } from './configuration/language.js';
import { compileSiteDocument, type CompiledDocument } from './content/compiler.js';
import { beginBuild, isReservedOutput, successfulBuild } from './verification/build-state.js';
import { rendererIdentity } from './verification/renderer-identity.js';
import { searchIndex } from './navigation/search-index.js';
import { planNavigation, renderNavigation, type PlannedNavigation } from './navigation/site-navigation.js';
import { planRedirects, renderRedirect, type PlannedRedirect } from './navigation/redirects.js';
import type { MarkdownHeading, MarkdownReference } from './rendering/markdown.js';
import { excludedByScope } from './configuration/scope.js';
import { browserBundles, browserScript } from './browser/assets.js';
import { verifiedResources, type VerifiedResource } from './verification/served-resources.js';

export interface SitePlan {
  schema: 1;
  language: string;
  interfaceLanguage: string;
  basePath: string;
  configurationSha256: string;
  legacySources: { path: string; sha256: string }[];
  navigation: PlannedNavigation[];
  redirects: PlannedRedirect[];
  scope: { exclude: string[]; skipped: ExcludedSource[]; unobserved: string[]; hidden: ExcludedSource[] };
  pages: { source: string; output: string; route: string; label: string; language: string; canonicalUrl: string | null; editUrl: string | null; sourceSha256: string; headings: MarkdownHeading[]; references: MarkdownReference[] }[];
  resources: { path: string; kind: 'image' | 'video' | 'caption' }[];
  links: { source: string; references: ResolvedReference[] }[];
  outputs: { path: string; sha256: string }[];
}

const digest = (content: string | Uint8Array): string => createHash('sha256').update(content).digest('hex');

function contains(root: string, child: string): boolean {
  const path = relative(root, child);
  return path !== '' && !isAbsolute(path) && path !== '..' && !path.startsWith(`..${sep}`);
}

const escapeHtml = (value: string): string => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');

const lang = (value: string, inherited: string): string => value === inherited ? '' : ` lang="${escapeHtml(value)}"`;
type PageSettings = Pick<SiteSettings, 'title' | 'language' | 'titleLanguage' | 'basePath' | 'identity'>;

function page(document: CompiledDocument, settings: PageSettings, stylesheet: string, scripts: string[], canonicalUrl?: string, editUrl?: string): string {
  const { metadata } = document;
  const { title, language, titleLanguage, basePath, identity } = settings;
  const contentLanguage = metadata.language ?? language;
  const pageTitleLanguage = metadata.title !== undefined || document.heading !== undefined ? contentLanguage : titleLanguage;
  const first = document.diagnostics[0];
  if (first) throw new Error(first.message);
  if (document.markupError) throw document.markupError;
  if (document.html === undefined) throw new Error('document rendering did not produce output');
  const safeTitle = escapeHtml(title);
  const pageTitle = escapeHtml(metadata.title ?? document.heading ?? title);
  const fields = (['description', 'audience', 'type', 'status', 'owner', 'last_reviewed', 'review_scope'] as const)
    .map((key) => metadata[key] === undefined ? '' : `<meta name="bijux:${key}" content="${escapeHtml(metadata[key])}">`).join('');
  const descriptionValue = metadata.description ?? identity.description;
  const description = descriptionValue === undefined ? '' : `<meta name="description" content="${escapeHtml(descriptionValue)}">`;
  const author = identity.author === undefined ? '' : `<meta name="author" content="${escapeHtml(identity.author)}">`;
  const canonical = canonicalUrl === undefined ? '' : `<link rel="canonical" href="${escapeHtml(canonicalUrl)}">`;
  const repositoryLanguage = identity.repositoryName === undefined ? interfaceLanguage : language;
  const repository = identity.repositoryUrl === undefined ? '' : ` <a class="site-source"${lang(repositoryLanguage, titleLanguage)} href="${escapeHtml(identity.repositoryUrl)}">${escapeHtml(identity.repositoryName ?? 'Source')}</a>`;
  const edit = editUrl === undefined ? '' : ` <a class="site-source"${lang(interfaceLanguage, titleLanguage)} href="${escapeHtml(editUrl)}">Edit this page</a>`;
  const runtime = scripts.join('');
  return `<!doctype html>\n<html lang="${escapeHtml(language)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="bijux:base-path" content="${escapeHtml(basePath)}"><title${lang(pageTitleLanguage, language)}>${pageTitle}</title>${description}${author}${canonical}${fields}<link rel="stylesheet" href="${stylesheet}">${runtime}</head><body><a class="skip-link"${lang(interfaceLanguage, language)} href="#bijux-main-content">Skip to content</a><header class="site-header"${lang(titleLanguage, language)}>${safeTitle}${repository}${edit}</header><main id="bijux-main-content" tabindex="-1"${lang(contentLanguage, language)}>\n${document.html}</main></body></html>\n`;
}

const theme = (): Promise<string> => readFile(new URL('../styles/theme.css', import.meta.url), 'utf8');

function navigation(output: string, language: string): string {
  const from = posix.dirname(output);
  const home = `${posix.relative(from, '.') || '.'}/`;
  const index = posix.relative(from, 'site-index.html');
  const search = posix.relative(from, 'search.html');
  return `<nav class="site-nav"${lang(interfaceLanguage, language)} aria-label="Site"><a href="${home}">Home</a><a href="${index}">All pages</a><a href="${search}">Search</a></nav>`;
}

function withNavigation(html: string, output: string, tree: PlannedNavigation[], language: string): string {
  return html.replace('<main id="bijux-main-content"', () => `${navigation(output, language)}${renderNavigation(tree, output, language)}<main id="bijux-main-content"`);
}

async function destination(project: string, output: string, initialize = false): Promise<string> {
  const root = await realpath(project);
  const artifacts = resolve(root, 'artifacts');
  const target = resolve(root, output);
  if (!contains(artifacts, target) || isReservedOutput(artifacts, target)) throw new Error('output must be inside the project artifacts directory');
  if (initialize) await mkdir(artifacts, { recursive: true });
  const actualArtifacts = await realpath(artifacts);
  if (actualArtifacts !== artifacts) throw new Error('artifacts must not be a symlink');
  const parent = await realpath(dirname(target));
  if (!contains(artifacts, target) || isReservedOutput(artifacts, target) || parent !== dirname(target) || (parent !== artifacts && !contains(artifacts, parent))) {
    throw new Error('output must be inside the project artifacts directory');
  }
  return target;
}

async function prepare(project: string): Promise<{ files: Map<string, string | Buffer>; receipt: string; plan: SitePlan }> {
  const settings = await siteSettings(project);
  const { documents: sources, images, videos, captions, excluded, hidden } = await discoverContent(project, settings.source, settings.scope);
  const pages = sources.map((source) => {
    try {
      const document = compileSiteDocument(source.content);
      const stylesheet = posix.relative(posix.dirname(source.output), 'theme.css');
      const diagram = document.diagram;
      const hasCode = document.blocks.some((block) => block.kind === 'code');
      const scripts = [
        ...(diagram ? [browserScript('diagram', posix.relative(posix.dirname(source.output), browserBundles.diagram.file))] : []),
        ...(hasCode ? [browserScript('codeCopy', posix.relative(posix.dirname(source.output), browserBundles.codeCopy.file))] : []),
      ];
      const directory = posix.dirname(source.output);
      const canonicalUrl = settings.identity.siteUrl === undefined ? undefined : new URL(directory === '.' ? './' : `${directory}/`, settings.identity.siteUrl).href;
      const repositoryBase = settings.identity.repositoryUrl?.replace(/\/?$/, '/');
      const editUrl = repositoryBase && settings.identity.editPath ? new URL(`${settings.identity.editPath}${source.path}`, repositoryBase).href : undefined;
      const html = page(document, settings, stylesheet, scripts, canonicalUrl, editUrl);
      if (document.searchText === undefined) throw new Error('document search text was not compiled');
      const offset = document.firstBodyLine - 1;
      return { source: source.path, output: source.output, label: document.metadata.title ?? document.heading ?? source.path, language: document.metadata.language ?? settings.language, html, text: document.searchText, diagram, hasCode, canonicalUrl: canonicalUrl ?? null, editUrl: editUrl ?? null,
        sourceSha256: digest(source.content), headings: document.headings.map((heading) => ({ ...heading, line: heading.line === null ? null : heading.line + offset })),
        references: document.references.map((reference) => ({ ...reference, line: reference.line === null ? null : reference.line + offset })) };
    } catch (error: unknown) {
      throw new Error(`${source.path}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
    }
  });
  const tree = planNavigation(settings.navigation, pages, settings.basePath);
  const resolved = resolveSiteLinks(pages, images.map((image) => image.path), videos.map((video) => video.path), captions.map((caption) => caption.path), settings.basePath);
  const redirects = planRedirects(settings.redirects, pages, settings.basePath, settings.scope, settings.identity.siteUrl);
  const css = await theme();
  const entries = pages.map((item) => {
    const directory = posix.dirname(item.output);
    const href = directory === '.' ? './' : `${directory}/`;
    return `<li><a href="${href}"${lang(item.language, interfaceLanguage)}>${escapeHtml(item.label)}</a></li>`;
  }).join('');
  const index = page(compileSiteDocument('---\ntitle: All pages\nlanguage: en\n---\n# All pages\n'), settings, 'theme.css', [])
    .replace('</main>', () => `<ul>${entries}</ul></main>`);
  const search = page(compileSiteDocument('---\ntitle: Search\nlanguage: en\n---\n# Search\n'), settings, 'theme.css', [browserScript('search', browserBundles.search.file)])
    .replace('</main>', '<p>Search requires JavaScript. Use the all-pages index instead if scripts are unavailable.</p><form id="site-search-form" role="search"><label for="site-search-query">Search the site</label> <input id="site-search-query" type="search" maxlength="100"></form><p id="site-search-status" role="status">Enter words to search the site.</p><ol id="site-search-results"></ol><button id="site-search-more" type="button" aria-controls="site-search-results" hidden>Show more results</button></main>');
  const labels = new Map(pages.map((item) => [item.source, item.label]));
  const languages = new Map(pages.map((item) => [item.source, item.language]));
  const texts = new Map(pages.map((item) => [item.source, item.text]));
  const headings = new Map(pages.map((item) => [item.source, item.headings]));
  const searchData = searchIndex(resolved.map((item) => {
    const text = texts.get(item.source);
    const language = languages.get(item.source);
    if (text === undefined || language === undefined) throw new Error(`compiled search content or language is missing: ${item.source}`);
    return { ...item, label: labels.get(item.source) ?? item.source, text, language, headings: headings.get(item.source) ?? [] };
  }));
  const files = new Map<string, string | Buffer>([
    ['theme.css', css], ['site-index.html', withNavigation(index, 'site-index.html', tree, settings.language)],
    ['search.html', withNavigation(search, 'search.html', tree, settings.language)], ['search-index.json', searchData],
    [browserBundles.search.file, await readFile(new URL('./browser/' + browserBundles.search.file, import.meta.url))],
    ...resolved.map((item): [string, string] => [item.output, withNavigation(item.html, item.output, tree, settings.language)]),
    ...redirects.map((item): [string, string] => [item.output, renderRedirect(item, settings.language)]),
    ...images.map((image): [string, Buffer] => [image.path, image.content]),
    ...videos.map((video): [string, Buffer] => [video.path, video.content]),
    ...captions.map((caption): [string, Buffer] => [caption.path, caption.content]),
  ]);
  if (settings.identity.siteUrl !== undefined) {
    const locations = pages.map((item) => {
      if (item.canonicalUrl === null) throw new Error(`canonical URL is missing: ${item.source}`);
      return `<url><loc>${escapeHtml(item.canonicalUrl)}</loc></url>`;
    }).join('');
    files.set('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${locations}</urlset>\n`);
  }
  if (pages.some((item) => item.diagram)) {
    files.set(browserBundles.diagram.file, await readFile(new URL('./browser/' + browserBundles.diagram.file, import.meta.url)));
  }
  if (pages.some((item) => item.hasCode)) files.set(browserBundles.codeCopy.file, await readFile(new URL('./browser/' + browserBundles.codeCopy.file, import.meta.url)));
  if (redirects.length) files.set(browserBundles.redirect.file, await readFile(new URL('./browser/' + browserBundles.redirect.file, import.meta.url)));
  const plan: SitePlan = {
    schema: 1,
    language: settings.language,
    interfaceLanguage,
    basePath: settings.basePath,
    configurationSha256: digest(JSON.stringify(settings)),
    legacySources: settings.legacySources,
    navigation: tree,
    redirects,
    scope: { exclude: settings.scope.exclude, skipped: excluded, hidden,
      unobserved: settings.scope.exclude.filter((pattern) => pattern.startsWith('!')
        ? ![...sources, ...images, ...videos, ...captions].some((item) => item.path === pattern.slice(2))
        : !excluded.some((item) => excludedByScope([pattern], item.path, item.kind === 'directory'))) },
    pages: pages.map((item) => ({ source: item.source, output: item.output,
      route: `${settings.basePath}${posix.dirname(item.output) === '.' ? '' : `${posix.dirname(item.output)}/`}`,
      label: item.label, language: item.language, canonicalUrl: item.canonicalUrl, editUrl: item.editUrl, sourceSha256: item.sourceSha256, headings: item.headings, references: item.references })),
    resources: [
      ...images.map((item) => ({ path: item.path, kind: 'image' as const })),
      ...videos.map((item) => ({ path: item.path, kind: 'video' as const })),
      ...captions.map((item) => ({ path: item.path, kind: 'caption' as const })),
    ],
    links: resolved.map((item) => ({ source: item.source, references: item.resolvedReferences })),
    outputs: [...files].map(([path, content]) => ({ path, sha256: digest(content) })),
  };
  const receipt = JSON.stringify({
    renderer: await rendererIdentity(),
    config: plan.configurationSha256,
    sources: sources.map((item) => ({ path: item.path, hash: digest(item.content) })),
    images: images.map((item) => ({ path: item.path, hash: digest(item.content) })),
    videos: videos.map((item) => ({ path: item.path, hash: digest(item.content) })),
    captions: captions.map((item) => ({ path: item.path, hash: digest(item.content) })),
    files: [...files].map(([path, content]) => ({ path, hash: digest(content) })),
  }) + '\n';
  return { files, receipt, plan };
}

/** Compute the same validated inputs and output identities as a build without writing a site. */
export async function planSite(project: string): Promise<SitePlan> {
  return (await prepare(project)).plan;
}

async function inventory(root: string, prefix = ''): Promise<string[]> {
  const files: string[] = [];
  for (const entry of await readdir(resolve(root, prefix), { withFileTypes: true })) {
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isSymbolicLink()) throw new Error(`site contains symlink: ${path}`);
    if (entry.isDirectory()) files.push(...await inventory(root, path));
    else if (entry.isFile()) files.push(path);
    else throw new Error(`site contains unsupported entry: ${path}`);
  }
  return files.sort();
}

/** Build a new site without replacing an existing output directory. */
export async function buildSite(project: string, output: string): Promise<void> {
  const target = await destination(project, output, true);
  const artifacts = resolve(await realpath(project), 'artifacts');
  const build = await beginBuild(artifacts, target);
  try {
    const prepared = await prepare(project);
    await mkdir(target);
    for (const [path, content] of prepared.files) {
      const file = resolve(target, path);
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, content, { flag: 'wx' });
    }
    await writeFile(resolve(target, 'build.json'), prepared.receipt, { flag: 'wx' });
    await build.succeed();
  } finally {
    await build.release();
  }
}

/** Verify one source snapshot and return exactly its serving root and plan. */
export async function verifiedSite(project: string, output: string): Promise<{ root: string; plan: SitePlan; resource: (path: string) => VerifiedResource | undefined }> {
  const target = await destination(project, output);
  const artifacts = resolve(await realpath(project), 'artifacts');
  const attempt = await successfulBuild(artifacts, target);
  const prepared = await prepare(project);
  if (!(await lstat(target)).isDirectory() || await realpath(target) !== target) throw new Error('site must be a real directory');
  const expected = [...prepared.files.keys(), 'build.json'].sort();
  if (JSON.stringify(await inventory(target)) !== JSON.stringify(expected)) throw new Error('site is incomplete or contains unexpected files');
  if (await readFile(resolve(target, 'build.json'), 'utf8') !== prepared.receipt) throw new Error('site is incomplete, stale or modified');
  const resources = await verifiedResources(target, prepared.files);
  if (await successfulBuild(artifacts, target) !== attempt) throw new Error('site is stale or its build changed during verification');
  return { root: target, plan: prepared.plan, resource: resources.get.bind(resources) };
}

/** Verify complete output against the current source, configuration and renderer. */
export async function checkSite(project: string, output: string): Promise<void> {
  await verifiedSite(project, output);
}
