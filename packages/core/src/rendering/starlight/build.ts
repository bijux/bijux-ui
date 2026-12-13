import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import type { DocumentSource, ImageSource } from '../../content/discovery.js';
import { parseSiteDocument } from '../../content/front-matter.js';
import { rewriteDirectoryIndexLinks } from './links.js';

interface StarlightInput {
  title: string;
  basePath: string;
  documents: DocumentSource[];
  images: ImageSource[];
}

/** Build from already-discovered inputs in a fresh, product-owned staging directory. */
export async function buildStarlight(input: StarlightInput, staging: string, output: string): Promise<void> {
  if (!/^\/(?:[A-Za-z0-9._~-]+\/)*$/.test(input.basePath) || input.basePath.split('/').some((part) => part === '.' || part === '..')) throw new Error('invalid site base path');
  const load = (name: string): Promise<unknown> => import(name);
  const [astro, integration, markdown, raw, sanitize] = await Promise.all([
    load('astro'), load('@astrojs/starlight'), load('@astrojs/markdown-remark'), load('rehype-raw'), load('rehype-sanitize'),
  ]) as [{ build: (options: Record<string, unknown>) => Promise<void> }, { default: (options: Record<string, unknown>) => unknown },
    { unified: (options: Record<string, unknown>) => unknown }, { default: unknown }, { default: unknown }];
  const root = resolve(staging);
  const docs = resolve(root, 'src/content/docs');
  await mkdir(docs, { recursive: true });
  const components = resolve(root, 'src/components');
  await mkdir(components, { recursive: true });
  await writeFile(resolve(components, 'ThemeProvider.astro'), `<script>import './theme.js';</script>\n`, { flag: 'wx' });
  await writeFile(resolve(components, 'ThemeSelect.astro'), `<label>Theme <select data-bijux-theme-key="bijux:theme:${input.basePath}"><option value="auto">System</option><option value="light">Light</option><option value="dark">Dark</option></select></label>\n`, { flag: 'wx' });
  await writeFile(resolve(components, 'theme.js'), await readFile(new URL('../../browser/starlight-theme.js', import.meta.url)), { flag: 'wx' });
  await writeFile(resolve(root, 'src/content.config.ts'), `import { defineCollection, z } from 'astro:content';\nimport { docsLoader } from '@astrojs/starlight/loaders';\nimport { docsSchema } from '@astrojs/starlight/schema';\nexport const collections = { docs: defineCollection({ loader: docsLoader(), schema: docsSchema({ extend: z.object({ audience: z.string().optional(), type: z.string().optional(), status: z.string().optional(), owner: z.string().optional(), last_reviewed: z.string().optional(), review_scope: z.string().optional() }) }) }) };\n`, { flag: 'wx' });
  for (const document of input.documents) {
    if (!/^[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*\.md$/.test(document.path)) throw new Error('unsupported Starlight document path');
    const { body, metadata } = parseSiteDocument(document.content);
    const target = resolve(docs, document.path);
    await mkdir(dirname(target), { recursive: true });
    const fields = { ...metadata, title: metadata.title ?? input.title };
    const frontmatter = Object.entries(fields).map(([key, value]) => `${key}: ${JSON.stringify(value)}`).join('\n');
    await writeFile(target, `---\n${frontmatter}\n---\n${body}`, { flag: 'wx' });
  }
  for (const image of input.images) {
    if (!/^[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*\.(?:png|jpe?g|gif|webp)$/i.test(image.path) || image.path.split('/').some((part) => part === '.' || part === '..')) throw new Error('unsupported Starlight image path');
    const target = resolve(docs, image.path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, image.content, { flag: 'wx' });
  }
  await astro.build({
    root, configFile: false, outDir: resolve(output), cacheDir: resolve(root, '.cache'),
    base: input.basePath, site: 'https://example.invalid',
    markdown: { processor: markdown.unified({ remarkPlugins: [rewriteDirectoryIndexLinks], rehypePlugins: [raw.default, sanitize.default] }) },
    vite: { environments: { prerender: { resolve: { noExternal: ['@astrojs/starlight'] } } } },
    integrations: [integration.default({ title: input.title, components: { ThemeProvider: './src/components/ThemeProvider.astro', ThemeSelect: './src/components/ThemeSelect.astro' } })], logLevel: 'warn',
  });
}
