import { createHash } from 'node:crypto';
import { interfaceLanguage } from '../configuration/language.js';
import { readFile, realpath } from 'node:fs/promises';
import { posix, resolve } from 'node:path';
import { compileSiteDocument } from './compiler.js';
import { inspectProject, type ProjectInspection } from './inspection.js';
import { imageMatches } from './discovery.js';
import { previewAnchors, rewritePreviewLinks } from './preview-links.js';
import { previewNavigation } from './preview-navigation.js';
import { DIAGRAM_DIAGNOSTIC_MESSAGE } from '../rendering/markdown.js';

export interface DiagnosticPreview {
  pages: Map<string, string>;
  assets: Map<string, Buffer>;
  report: ProjectInspection;
  rendered: string[];
}

const escape = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
const css = 'body{font:16px/1.6 system-ui,sans-serif;max-width:70rem;margin:auto;padding:1rem;color:#172438}a{color:#0756a5}aside{background:#fff1c4;border:2px solid #946600;padding:1rem}pre{overflow:auto;max-width:100%}table{border-collapse:collapse;width:100%;table-layout:fixed}td,th{border:1px solid #9aa8b5;padding:.4rem;overflow-wrap:anywhere}';
const banner = '<aside role="status"><strong>Diagnostic preview — incomplete and not publishable.</strong> Assets, links, navigation and unsupported content may be missing. <a href="/">See omitted inputs and diagnostics</a>.</aside>';

const lang = (value: string, inherited: string): string => value === inherited ? '' : ` lang="${escape(value)}"`;

function page(title: string, body: string, navigation: string, language: string, contentLanguage: string, titleLanguage = contentLanguage): string {
  const warning = banner.replace('<aside role="status">', `<aside role="status"${lang(interfaceLanguage, language)}>`);
  return `<!doctype html>\n<html lang="${escape(language)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title${lang(titleLanguage, language)}>${escape(title)}</title><link rel="stylesheet" href="/diagnostic.css"></head><body>${warning}${navigation}<main${lang(contentLanguage, language)}>${body}</main></body></html>\n`;
}

/** Prepare an incomplete, in-memory view. It is not a build or publication receipt. */
export async function diagnosticPreview(project: string, source = 'docs'): Promise<DiagnosticPreview> {
  const report = await inspectProject(project, source);
  const language = report.language ?? '';
  const root = await realpath(resolve(project, source));
  const pages = new Map<string, string>();
  const assets = new Map<string, Buffer>();
  const routes = new Map<string, string>();
  const bodies = new Map<string, { title: string; html: string; language: string }>();
  const rendered: string[] = [];
  let renderedBytes = 0;
  let limited = false;
  const failures = new Set(report.diagnostics.filter((item) => item.code.startsWith('DOCUMENT_')
    && !(item.code === 'DOCUMENT_SYNTAX' && item.message === DIAGRAM_DIAGNOSTIC_MESSAGE)).map((item) => item.path));
  for (const input of report.inputs) {
    if (input.kind !== 'document' || input.scope === 'legacy-excluded' || failures.has(input.path) || input.bytes > 1_048_576
        || input.path.split('/').some((part) => part.startsWith('.'))) continue;
    const file = resolve(root, input.path);
    if (await realpath(file) !== file) throw new Error(`source changed during preview: ${input.path}`);
    const bytes = await readFile(file);
    if (createHash('sha256').update(bytes).digest('hex') !== input.sha256) throw new Error(`source changed during preview: ${input.path}`);
    const document = compileSiteDocument(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes));
    if (document.diagnostics.some((item) => item.message !== DIAGRAM_DIAGNOSTIC_MESSAGE) || document.markupError || document.html === undefined) continue;
    const stem = input.path.slice(0, -3);
    const route = posix.basename(stem) === 'index' ? posix.dirname(stem) : stem;
    const url = route === '.' ? '/pages/' : `/pages/${route}/`;
    if ([...routes.values()].includes(url)) throw new Error(`duplicate diagnostic route: ${input.path}`);
    const html = document.diagram ? `<aside role="status"${lang(interfaceLanguage, document.metadata.language ?? language)}><strong>Diagram source only.</strong> Diagrams are not rendered in this diagnostic preview.</aside>` + document.html : document.html;
    const contentLanguage = document.metadata.language ?? language;
    const output = page(document.metadata.title ?? document.heading ?? input.path, html, '', language, contentLanguage);
    const size = Buffer.byteLength(output);
    if (rendered.length >= 200 || renderedBytes + size > 20_971_520) { limited = true; continue; }
    routes.set(input.path, url);
    bodies.set(input.path, { title: document.metadata.title ?? document.heading ?? input.path, html, language: contentLanguage });
    rendered.push(input.path);
    renderedBytes += size;
  }
  if (limited) report.diagnostics.push({ code: 'PREVIEW_LIMIT', path: '.', line: null, message: 'preview is limited to 200 documents and 20 MiB of rendered pages' });
  const referencesBySource = new Map<string, typeof report.references>();
  for (const reference of report.references) {
    const previous = referencesBySource.get(reference.source) ?? [];
    previous.push(reference);
    referencesBySource.set(reference.source, previous);
  }
  const assetRoutes = new Map<string, string>();
  let assetBytes = 0;
  const requested = new Set(report.references.filter((reference) => routes.has(reference.source) && reference.kind === 'image' && reference.status === 'present' && reference.target !== null).map((reference) => reference.target!));
  for (const input of report.inputs) {
    if (!requested.has(input.path) || input.kind !== 'asset' || input.scope === 'legacy-excluded' || !/\.(?:png|jpe?g|gif|webp)$/i.test(input.path)
        || !input.path.split('/').every((part) => !part.startsWith('.') && /^[A-Za-z0-9_.-]+$/.test(part))) continue;
    if (input.bytes > 10_485_760 || assetBytes + input.bytes > 52_428_800 || assets.size >= 1000) {
      report.diagnostics.push({ code: 'PREVIEW_ASSET_LIMIT', path: input.path, line: null, message: 'image exceeds diagnostic preview limits' });
      continue;
    }
    const file = resolve(root, input.path);
    if (await realpath(file) !== file) throw new Error(`source changed during preview: ${input.path}`);
    const bytes = await readFile(file);
    if (bytes.length !== input.bytes || createHash('sha256').update(bytes).digest('hex') !== input.sha256) throw new Error(`source changed during preview: ${input.path}`);
    if (!imageMatches(input.path, bytes)) {
      report.diagnostics.push({ code: 'PREVIEW_ASSET_INVALID', path: input.path, line: null, message: 'image signature does not match its extension' });
      continue;
    }
    const url = `/assets/${input.path}`;
    assets.set(url, bytes);
    assetRoutes.set(input.path, url);
    assetBytes += bytes.length;
  }
  let finalBytes = 0;
  const anchors = new Map([...bodies].map(([name, body]) => [name, previewAnchors(body.html)]));
  for (const [name, body] of bodies) {
    const references = referencesBySource.get(name) ?? [];
    const navigation = previewNavigation(report.navigationTree, routes, anchors, name, language);
    const output = page(body.title, rewritePreviewLinks(body.html, references, routes, assetRoutes, anchors, body.language), navigation, language, body.language);
    finalBytes += Buffer.byteLength(output);
    if (finalBytes > 20_971_520) throw new Error('rewritten diagnostic preview exceeds 20 MiB');
    pages.set(routes.get(name)!, output);
  }
  const shown = new Set(rendered);
  for (const name of assetRoutes.keys()) shown.add(name);
  const links = rendered.map((name) => {
    const stem = name.slice(0, -3);
    const route = posix.basename(stem) === 'index' ? posix.dirname(stem) : stem;
    const url = route === '.' ? '/pages/' : `/pages/${route}/`;
    return `<li><a href="${escape(url)}">${escape(name)}</a></li>`;
  }).join('');
  const omitted = report.inputs.filter((input) => !shown.has(input.path)).map((input) => `<li>${escape(input.path)} — ${input.scope === 'legacy-excluded' ? 'legacy excluded' : 'not rendered'}</li>`).join('');
  const diagnostics = report.diagnostics.map((item) => `<li>${escape(item.path)}${item.line === null ? '' : `:${item.line}`} — ${escape(item.code)}: ${escape(item.message)}</li>`).join('');
  const omittedCount = report.inputs.length - shown.size;
  pages.set('/', page('Diagnostic preview', `<h1>Diagnostic preview</h1><p>${rendered.length} documents rendered; ${omittedCount} ${omittedCount === 1 ? 'input' : 'inputs'} omitted. This view is not a complete site.</p><h2>Rendered documents</h2><ul>${links}</ul><h2>Omitted inputs</h2><ul>${omitted}</ul><h2>Diagnostics</h2><ul>${diagnostics}</ul>`, previewNavigation(report.navigationTree, routes, anchors, undefined, language), language, interfaceLanguage));
  pages.set('/diagnostic.css', css);
  return { pages, assets, report, rendered };
}
