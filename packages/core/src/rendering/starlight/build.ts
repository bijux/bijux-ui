import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { parse, type DefaultTreeAdapterTypes } from 'parse5';
import MarkdownIt from 'markdown-it';
import { imageMatches, type DocumentSource, type ImageSource } from '../../content/discovery.js';
import { configuredNavigation, type ConfiguredNavigation } from '../../configuration/navigation.js';
import { siteIdentity, type SiteIdentity } from '../../configuration/identity.js';
import { publicationScope, type PublicationScope } from '../../configuration/scope.js';
import { configuredRedirects, type ConfiguredRedirect } from '../../configuration/redirects.js';
import { documentOutput } from '../../navigation/routes.js';
import { planRedirects, renderRedirect } from '../../navigation/redirects.js';
import { planNavigation } from '../../navigation/site-navigation.js';
import { parseSiteDocument } from '../../content/front-matter.js';
import { rewriteDirectoryIndexLinks } from './links.js';
import { validateSiteResources } from './resources.js';
import { validateSiteLinks } from './site-links.js';
import { validatePreviewDiscovery } from './discovery.js';

interface StarlightInput {
  title: string;
  basePath: string;
  documents: DocumentSource[];
  images: ImageSource[];
  logo?: string;
  navigation?: ConfiguredNavigation[];
  redirects?: ConfiguredRedirect[];
  scope?: PublicationScope;
  identity?: SiteIdentity;
  legacySources?: { path: string; sha256: string }[];
  preview?: { sourceRevision: string; imageDigest: string; workflowUrl: string; limitations: string[] };
}

const escapeHtml = (value: string): string => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;').replaceAll('{', '&#123;').replaceAll('}', '&#125;');

export function countMermaidDiagrams(input: StarlightInput): number {
  const markdown = new MarkdownIt();
  return input.documents.reduce((total, document) => total + markdown.parse(parseSiteDocument(document.content).body, {})
    .filter((token) => token.type === 'fence' && token.info.trim().split(/\s+/)[0]?.toLowerCase() === 'mermaid').length, 0);
}

function diagramSources(input: StarlightInput): Record<string, string[]> {
  const markdown = new MarkdownIt();
  const result: Record<string, string[]> = Object.create(null) as Record<string, string[]>;
  for (const document of input.documents) {
    const sources = markdown.parse(parseSiteDocument(document.content).body, {})
      .filter((token) => token.type === 'fence' && token.info.trim().split(/\s+/)[0]?.toLowerCase() === 'mermaid')
      .map((token) => token.content);
    if (sources.length > 20 || sources.some((source) => source.length > 50_000)) throw new Error(`diagram source exceeds limits: ${document.path}`);
    if (sources.length) result[documentOutput(document.path).replace(/index\.html$/, '')] = sources;
  }
  return result;
}

function previewBanner(preview: StarlightInput['preview'], diagrams: number): string {
  const diagramNotice = diagrams ? `<p>${diagrams} Mermaid diagram${diagrams === 1 ? ' is' : 's are'} shown with experimental isolated rendering; source remains available and rendering may fail.</p>` : '';
  if (!preview) return `<aside data-pagefind-ignore><strong>Bijux UI preview — non-production</strong><p>Local preview; source and image identities are not recorded.</p>${diagramNotice}</aside>`;
  if (!/^[a-f0-9]{40}$/.test(preview.sourceRevision) || !/^sha256:[a-f0-9]{64}$/.test(preview.imageDigest)
      || !Array.isArray(preview.limitations) || !preview.limitations.length || preview.limitations.length > 20
      || preview.limitations.some((item) => typeof item !== 'string' || !item.trim() || item.length > 1000 || /[\u0000-\u001f\u007f]/.test(item))) throw new Error('invalid preview identity or limitations');
  let workflow: URL;
  try { workflow = new URL(preview.workflowUrl); } catch { throw new Error('invalid preview workflow URL'); }
  if (workflow.protocol !== 'https:' || workflow.hostname !== 'github.com' || workflow.port || workflow.username || workflow.password || workflow.search || workflow.hash) throw new Error('invalid preview workflow URL');
  return `<aside data-pagefind-ignore><strong>Bijux UI preview — non-production</strong><p>Source <code>${preview.sourceRevision}</code>; image <code>${preview.imageDigest}</code>. <a href="${escapeHtml(workflow.href)}">Build record</a></p><p>Known limitations: ${preview.limitations.map(escapeHtml).join('; ')}</p>${diagramNotice}</aside>`;
}

/** Recheck discovery invariants before any untrusted content reaches the framework. */
export function validateStarlightInput(input: StarlightInput): void {
  if (typeof input.title !== 'string' || !input.title.trim() || input.title.length > 200 || /[\u0000-\u001f\u007f]/.test(input.title)) throw new Error('invalid site title');
  if (typeof input.basePath !== 'string' || input.basePath.length > 1024 || !/^\/(?:[A-Za-z0-9._~-]+\/)*$/.test(input.basePath)
      || input.basePath.split('/').some((part) => part === '.' || part === '..')) throw new Error('invalid site base path');
  if (!Array.isArray(input.documents) || input.documents.length > 1000 || !Array.isArray(input.images) || input.images.length > 1000) throw new Error('documentation source exceeds size or page limit');
  let documentBytes = 0;
  let imageBytes = 0;
  const outputs = new Set<string>();
  for (const document of input.documents) {
    if (typeof document.path !== 'string' || document.path.length > 1024 || document.path.split('/').length > 21
        || !/^[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*\.md$/.test(document.path)) throw new Error('unsupported Starlight document path');
    if (typeof document.content !== 'string') throw new Error(`invalid document content: ${document.path}`);
    const size = Buffer.byteLength(document.content, 'utf8');
    documentBytes += size;
    if (size > 1_048_576 || documentBytes > 20_971_520) throw new Error('documentation source exceeds size or page limit');
    const output = documentOutput(document.path);
    if (document.output !== output) throw new Error(`document output does not match its route: ${document.path}`);
    if (outputs.has(output.toLowerCase())) throw new Error(`duplicate documentation route: ${output}`);
    outputs.add(output.toLowerCase());
    parseSiteDocument(document.content);
  }
  if (!input.documents.some((document) => document.path === 'index.md')) throw new Error('source must contain index.md');
  for (const image of input.images) {
    if (typeof image.path !== 'string' || image.path.length > 1024 || image.path.split('/').length > 21 || !/^[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*\.(?:png|jpe?g|gif|webp)$/i.test(image.path)
        || image.path.split('/').some((part) => part === '.' || part === '..' || part.startsWith('.'))) throw new Error('unsupported Starlight image path');
    if (!Buffer.isBuffer(image.content)) throw new Error(`invalid image content: ${image.path}`);
    imageBytes += image.content.length;
    if (image.content.length > 10_485_760 || imageBytes > 52_428_800) throw new Error('documentation images exceed size or count limit');
    if (!imageMatches(image.path, image.content)) throw new Error(`image signature does not match extension: ${image.path}`);
    if (outputs.has(image.path.toLowerCase())) throw new Error(`duplicate documentation output: ${image.path}`);
    outputs.add(image.path.toLowerCase());
  }
  if (input.logo && !input.images.some((image) => image.path === input.logo)) throw new Error('configured logo is not an admitted image');
  configuredNavigation(input.navigation ?? [], 'navigation');
  configuredRedirects(input.redirects, 'redirects');
  publicationScope(input.scope, 'scope');
  if (input.legacySources !== undefined && (!Array.isArray(input.legacySources) || input.legacySources.length > 11 || input.legacySources.some((source) => !source || typeof source.path !== 'string' || typeof source.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(source.sha256)))) throw new Error('invalid legacy source identities');
  if (input.identity) {
    const identity = input.identity;
    if (Object.keys(identity).some((key) => !['siteUrl', 'description', 'author', 'repositoryUrl', 'repositoryName', 'editPath'].includes(key))) throw new Error('unsupported site identity');
    siteIdentity({ site_url: identity.siteUrl, description: identity.description, author: identity.author, repository_url: identity.repositoryUrl, repository_name: identity.repositoryName, edit_path: identity.editPath }, input.basePath, 'site identity');
  }
  previewBanner(input.preview, 0);
  diagramSources(input);
}

function sidebar(entries: ConfiguredNavigation[], documents: DocumentSource[]): Record<string, unknown>[] {
  const sources = new Set(documents.map((document) => document.path));
  return entries.map((entry) => {
    if ('children' in entry) return { label: entry.label, items: sidebar(entry.children, documents) };
    const [source, anchor] = entry.page.split('#');
    if (!source || !sources.has(source)) throw new Error(`navigation page is missing: ${entry.page}`);
    const path = source === 'index.md' ? '' : source.endsWith('/index.md') ? source.slice(0, -'index.md'.length) : `${source.slice(0, -3)}/`;
    return { label: entry.label, link: `/${path}${anchor ? `#${anchor}` : ''}` };
  });
}

/** Build from already-discovered inputs in a fresh, product-owned staging directory. */
export async function buildStarlight(input: StarlightInput, staging: string, output: string): Promise<void> {
  validateStarlightInput(input);
  const diagrams = diagramSources(input);
  const hasDiagrams = Object.keys(diagrams).length > 0;
  const load = (name: string): Promise<unknown> => import(name);
  const [astro, integration, markdown, raw, sanitize] = await Promise.all([
    load('astro'), load('@astrojs/starlight'), load('@astrojs/markdown-remark'), load('rehype-raw'), load('rehype-sanitize'),
  ]) as [{ build: (options: Record<string, unknown>) => Promise<void> }, { default: (options: Record<string, unknown>) => unknown },
    { unified: (options: Record<string, unknown>) => unknown }, { default: unknown }, { default: unknown }];
  const root = resolve(staging);
  const docs = resolve(root, 'src/content/docs');
  await mkdir(docs, { recursive: true });
  const publicAssets = resolve(root, 'public');
  await mkdir(publicAssets, { recursive: true });
  await writeFile(resolve(publicAssets, 'favicon.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="12" fill="#27233a"/><path d="M19 12h17c9 0 14 4 14 11 0 4-2 7-6 9 5 1 8 5 8 10 0 7-6 11-15 11H19zm10 8v9h6c3 0 5-2 5-5s-2-4-5-4zm0 17v9h7c4 0 6-2 6-5s-2-4-6-4z" fill="#fff"/></svg>\n', { flag: 'wx' });
  const components = resolve(root, 'src/components');
  await mkdir(components, { recursive: true });
  await writeFile(resolve(components, 'Banner.astro'), `${previewBanner(input.preview, countMermaidDiagrams(input))}\n`, { flag: 'wx' });
  await writeFile(resolve(components, 'ThemeProvider.astro'), `<script>import './theme.js';</script>\n`, { flag: 'wx' });
  await writeFile(resolve(components, 'ThemeSelect.astro'), `<label>Theme <select data-bijux-theme-key="bijux:theme:${input.basePath}"><option value="auto">System</option><option value="light">Light</option><option value="dark">Dark</option></select></label>\n`, { flag: 'wx' });
  await writeFile(resolve(components, 'theme.js'), await readFile(new URL('../../browser/starlight-theme.js', import.meta.url)), { flag: 'wx' });
  await writeFile(resolve(root, 'src/content.config.ts'), `import { defineCollection, z } from 'astro:content';\nimport { docsLoader } from '@astrojs/starlight/loaders';\nimport { docsSchema } from '@astrojs/starlight/schema';\nexport const collections = { docs: defineCollection({ loader: docsLoader(), schema: docsSchema({ extend: z.object({ audience: z.string().optional(), type: z.string().optional(), status: z.string().optional(), owner: z.string().optional(), last_reviewed: z.string().optional(), review_scope: z.string().optional() }) }) }) };\n`, { flag: 'wx' });
  for (const document of input.documents) {
    const { body, metadata } = parseSiteDocument(document.content);
    const target = resolve(docs, document.path);
    await mkdir(dirname(target), { recursive: true });
    const repository = input.identity?.repositoryUrl;
    const editPath = input.identity?.editPath;
    const editUrl = repository && editPath ? new URL(`${editPath}${document.path}`, repository.replace(/\/?$/, '/')).href : undefined;
    const canonical = input.identity?.siteUrl ? new URL(documentOutput(document.path).replace(/index\.html$/, ''), input.identity.siteUrl).href : undefined;
    const fields = { ...metadata, title: metadata.title ?? input.title, ...(editUrl ? { editUrl } : {}), ...(canonical ? { head: [{ tag: 'link', attrs: { rel: 'canonical', href: canonical } }] } : {}) };
    const frontmatter = Object.entries(fields).map(([key, value]) => `${key}: ${JSON.stringify(value)}`).join('\n');
    await writeFile(target, `---\n${frontmatter}\n---\n${body}`, { flag: 'wx' });
  }
  for (const image of input.images) {
    const target = resolve(docs, image.path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, image.content, { flag: 'wx' });
  }
  await astro.build({
    root, configFile: false, outDir: resolve(output), cacheDir: resolve(root, '.cache'),
    base: input.basePath,
    markdown: { processor: markdown.unified({ remarkPlugins: [rewriteDirectoryIndexLinks], rehypePlugins: [raw.default, sanitize.default] }) },
    vite: { environments: { prerender: { resolve: { noExternal: ['@astrojs/starlight'] } } } },
    integrations: [integration.default({ title: input.title, ...(input.identity?.description ? { description: input.identity.description } : {}), ...(input.identity?.repositoryUrl ? { social: [{ icon: 'link', label: input.identity.repositoryName ?? 'Source', href: input.identity.repositoryUrl }] } : {}), ...(input.logo ? { logo: { src: `./src/content/docs/${input.logo}`, alt: input.title } } : {}), sidebar: sidebar(input.navigation ?? [], input.documents), head: [{ tag: 'meta', attrs: { name: 'robots', content: 'noindex,nofollow' } }, ...(input.identity?.author ? [{ tag: 'meta', attrs: { name: 'author', content: input.identity.author } }] : []), ...(hasDiagrams ? [{ tag: 'meta', attrs: { name: 'bijux:base-path', content: input.basePath } }, { tag: 'script', attrs: { src: `${input.basePath}diagram-client.js`, defer: true } }] : [])], components: { Banner: './src/components/Banner.astro', ThemeProvider: './src/components/ThemeProvider.astro', ThemeSelect: './src/components/ThemeSelect.astro' } })], logLevel: 'warn',
  });
  if (hasDiagrams) {
    const broker = await readFile(new URL('../../browser/mermaid-broker-runtime.js', import.meta.url));
    const hash = `sha256-${createHash('sha256').update(broker).digest('base64')}`;
    const policy = `default-src 'none'; script-src '${hash}'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; font-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'`;
    await writeFile(resolve(output, 'diagram-sources.json'), `${JSON.stringify(diagrams)}\n`, { flag: 'wx' });
    await writeFile(resolve(output, 'diagram-client.js'), await readFile(new URL('../../browser/mermaid-client-runtime.js', import.meta.url)), { flag: 'wx' });
    await writeFile(resolve(output, 'diagram-broker.js'), broker, { flag: 'wx' });
    await writeFile(resolve(output, 'diagram-broker.html'), `<!doctype html><html><head><meta charset="utf-8"><meta name="robots" content="noindex,nofollow"><meta http-equiv="Content-Security-Policy" content="${policy}"><script src="diagram-broker.js" integrity="${hash}" crossorigin="anonymous" defer></script></head><body></body></html>\n`, { flag: 'wx' });
  }
  const redirects = configuredRedirects(input.redirects, 'redirects');
  if (redirects.length || input.navigation?.length) {
    const pages = await Promise.all(input.documents.map(async (document) => {
      const path = documentOutput(document.path);
      const tree = parse(await readFile(resolve(output, path), 'utf8'));
      const headings: { level: number; id: string; text: string; line: null }[] = [];
      const visit = (node: DefaultTreeAdapterTypes.Node): void => {
        if ('tagName' in node && /^h[1-6]$/.test(node.tagName)) for (const attr of node.attrs) if (attr.name === 'id') headings.push({ level: 0, id: attr.value, text: '', line: null });
        if ('childNodes' in node) node.childNodes.forEach(visit);
      };
      visit(tree);
      return { source: document.path, output: path, headings };
    }));
    planNavigation(input.navigation ?? [], pages, input.basePath);
    if (redirects.length) {
      const planned = planRedirects(redirects, pages, input.basePath, input.scope ?? { exclude: [] });
      await writeFile(resolve(output, 'redirect-runtime.js'), await readFile(new URL('../../browser/redirect-runtime.js', import.meta.url)), { flag: 'wx' });
      for (const redirect of planned) {
        const target = resolve(output, redirect.output);
        await mkdir(dirname(target), { recursive: true });
        await writeFile(target, renderRedirect(redirect), { flag: 'wx' });
      }
    }
  }
  await validateSiteResources(output, input.basePath);
  await validateSiteLinks(output, input.basePath);
  await validatePreviewDiscovery(output);
}
