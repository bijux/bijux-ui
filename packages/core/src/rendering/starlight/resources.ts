import { lstat, readFile, readdir } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { parse, type DefaultTreeAdapterTypes } from 'parse5';
import { cssResourceReferences } from './css-resources.js';

/** Check active resource references in generated HTML before an adapter build can succeed. */
export async function validateSiteResources(output: string, basePath: string): Promise<void> {
  const root = resolve(output);
  const pages: string[] = [];
  const stylesheets: string[] = [];
  async function collect(prefix = ''): Promise<void> {
    for (const entry of await readdir(resolve(root, prefix), { withFileTypes: true })) {
      const path = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink()) throw new Error(`site contains symlink: ${path}`);
      if (entry.isDirectory()) await collect(path);
      else if (entry.isFile() && path.endsWith('.html')) pages.push(path);
      else if (entry.isFile() && path.endsWith('.css')) stylesheets.push(path);
      else if (!entry.isFile()) throw new Error(`site contains unsupported entry: ${path}`);
    }
  }
  await collect();
  const host = 'https://bijux.invalid';
  async function check(reference: string, owner: string, ownerUrl: URL): Promise<void> {
    let targetUrl: URL;
    try { targetUrl = new URL(reference, ownerUrl); } catch { throw new Error(`invalid site resource in ${owner}`); }
    if (targetUrl.origin !== host || !targetUrl.pathname.startsWith(basePath)) throw new Error(`unapproved site resource in ${owner}: ${reference}`);
    let path: string;
    try { path = decodeURIComponent(targetUrl.pathname.slice(basePath.length)); } catch { throw new Error(`invalid site resource encoding in ${owner}`); }
    const target = resolve(root, path);
    const part = relative(root, target);
    if (!part || isAbsolute(part) || part === '..' || part.startsWith(`..${sep}`)) throw new Error(`site resource escapes output in ${owner}`);
    let info;
    try { info = await lstat(target); } catch { throw new Error(`site resource is missing in ${owner}: ${reference}`); }
    if (!info.isFile() || info.isSymbolicLink()) throw new Error(`site resource is not a regular file in ${owner}: ${reference}`);
  }
  for (const page of pages.sort()) {
    const document = parse(await readFile(resolve(root, page), 'utf8'));
    const pageUrl = new URL(`${basePath}${page.replace(/index\.html$/, '')}`, host);
    const urls: string[] = [];
    const refreshes: string[] = [], declaredRedirects: string[] = [], anchors: string[] = [];
    function visit(node: DefaultTreeAdapterTypes.Node): void {
      if ('tagName' in node) {
        const attrs = new Map(node.attrs.map((attribute) => [attribute.name.toLowerCase(), attribute.value]));
        if ([...attrs.keys()].some((name) => name.startsWith('on'))) throw new Error(`event handler in generated site: ${page}`);
        if (['iframe', 'object', 'embed', 'form', 'base', 'image', 'use', 'foreignObject', 'animate', 'animateMotion', 'animateTransform', 'set', 'feImage'].includes(node.tagName)) throw new Error(`embedded active content in generated site: ${page}`);
        if (attrs.has('srcset')) throw new Error(`unsupported responsive resource in generated site: ${page}`);
        if (node.tagName === 'a' && attrs.has('href')) anchors.push(attrs.get('href')!);
        if (node.tagName === 'meta') {
          if ((attrs.get('http-equiv') ?? '').toLowerCase() === 'refresh') refreshes.push(attrs.get('content') ?? '');
          if ((attrs.get('name') ?? '').toLowerCase() === 'bijux:redirect') declaredRedirects.push(attrs.get('content') ?? '');
        }
        const inlineStyle = attrs.get('style');
        if (inlineStyle) urls.push(...cssResourceReferences(inlineStyle));
        if (['img', 'script', 'audio', 'video', 'source', 'track'].includes(node.tagName)) {
          for (const attribute of ['src', 'poster']) { const value = attrs.get(attribute); if (value) urls.push(value); }
        }
        if (node.tagName === 'link') {
          const rel = attrs.get('rel') ?? '';
          if (/(?:^|\s)(?:preconnect|dns-prefetch)(?:\s|$)/i.test(rel)) throw new Error(`unsupported connection hint in generated site: ${page}`);
          if (/(?:^|\s)(?:stylesheet|icon|preload|modulepreload|prefetch|manifest)(?:\s|$)/i.test(rel)) {
            const href = attrs.get('href'); if (href) urls.push(href);
          }
        }
      }
      if ('tagName' in node && node.tagName === 'style') {
        const content = node.childNodes.filter((child) => child.nodeName === '#text').map((child) => 'value' in child ? child.value : '').join('');
        urls.push(...cssResourceReferences(content));
      }
      if ('childNodes' in node) node.childNodes.forEach(visit);
    }
    visit(document);
    if (refreshes.length || declaredRedirects.length) {
      if (refreshes.length !== 1 || declaredRedirects.length !== 1 || !declaredRedirects[0]
          || refreshes[0] !== `0; url=${declaredRedirects[0]}` || !anchors.includes(declaredRedirects[0])) throw new Error(`unapproved redirect in generated site: ${page}`);
      let redirect: URL;
      try { redirect = new URL(declaredRedirects[0], pageUrl); } catch { throw new Error(`invalid redirect in generated site: ${page}`); }
      if (redirect.origin !== host || !redirect.pathname.startsWith(basePath)) throw new Error(`unapproved redirect in generated site: ${page}`);
    }
    for (const reference of urls) await check(reference, page, pageUrl);
  }
  for (const stylesheet of stylesheets.sort()) {
    const css = await readFile(resolve(root, stylesheet), 'utf8');
    for (const reference of cssResourceReferences(css)) await check(reference, stylesheet, new URL(`${basePath}${stylesheet}`, host));
  }
}
