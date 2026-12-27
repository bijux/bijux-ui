import MarkdownIt from 'markdown-it';
import type Token from 'markdown-it/lib/token.mjs';
import footnote from 'markdown-it-footnote';
import definitionLists from 'markdown-it-deflist';
import { tasklist } from '@mdit/plugin-tasklist';
import GithubSlugger from 'github-slugger';
import { admitHtml, hasAuthoredControl, htmlProse } from './safe-html.js';
import { isAdmittedDiagram } from './diagram-syntax.js';
import { authoredHtmlReferences } from '../content/html-references.js';
import { contentSearchText } from '../content/search-text.js';
import { readingComponents } from './reading-components.js';
import { codeHighlighting } from './code-highlighting.js';

function addFootnotes(engine: MarkdownIt): MarkdownIt {
  engine.use(footnote);
  const reference = engine.renderer.rules.footnote_ref;
  const backlink = engine.renderer.rules.footnote_anchor;
  const section = engine.renderer.rules.footnote_block_open;
  if (!reference || !backlink || !section) throw new Error('footnote renderer is incomplete');
  engine.renderer.rules.footnote_ref = (tokens, index, options, env, renderer) => {
    const id: unknown = tokens[index]?.meta?.id;
    const subId: unknown = tokens[index]?.meta?.subId;
    if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 0) throw new Error('invalid footnote identifier');
    if (typeof subId !== 'number' || !Number.isSafeInteger(subId) || subId < 0) throw new Error('invalid footnote reference');
    const occurrence = subId > 0 ? `, reference ${subId + 1}` : '';
    return reference(tokens, index, options, env, renderer).replace('<a ', `<a role="doc-noteref" aria-label="Footnote ${id + 1}${occurrence}" `);
  };
  engine.renderer.rules.footnote_anchor = (tokens, index, options, env, renderer) => {
    const id: unknown = tokens[index]?.meta?.id;
    const subId: unknown = tokens[index]?.meta?.subId;
    if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 0) throw new Error('invalid footnote identifier');
    if (typeof subId !== 'number' || !Number.isSafeInteger(subId) || subId < 0) throw new Error('invalid footnote reference');
    const occurrence = subId > 0 ? `, occurrence ${subId + 1}` : '';
    return backlink(tokens, index, options, env, renderer).replace('<a ', `<a role="doc-backlink" aria-label="Back to reference ${id + 1}${occurrence}" `);
  };
  engine.renderer.rules.footnote_block_open = (tokens, index, options, env, renderer) =>
    section(tokens, index, options, env, renderer).replace('<section class="footnotes">', '<section class="footnotes" role="doc-endnotes" aria-label="Footnotes">');
  return engine;
}

function useTableAlignment(engine: MarkdownIt): MarkdownIt {
  engine.renderer.rules.table_open = () => '<div class="table-scroll" role="region" aria-label="Scrollable table" tabindex="0">\n<table>\n';
  engine.renderer.rules.table_close = () => '</table>\n</div>\n';
  engine.core.ruler.push('table_alignment_classes', (state) => {
    for (const token of state.tokens) {
      if (token.type !== 'th_open' && token.type !== 'td_open') continue;
      const style = token.attrGet('style');
      if (style === null) continue;
      const match = /^text-align:(left|center|right)$/.exec(style);
      if (!match) throw new Error('unsupported generated table alignment');
      token.attrSet('class', `table-align-${match[1]}`);
      token.attrs?.splice(token.attrIndex('style'), 1);
    }
  });
  return engine;
}

function addReadingLists(engine: MarkdownIt): MarkdownIt {
  engine.use(definitionLists).use(tasklist, { disabled: true, label: true });
  engine.core.ruler.after('task_list', 'task_labels', (state) => {
    for (const token of state.tokens) {
      const children = token.children;
      if (!children) continue;
      for (let index = 0; index + 1 < children.length; index += 1) {
        const input = children[index];
        const label = children[index + 1];
        if (input?.type !== 'checkbox_input' || label?.type !== 'label_open') continue;
        const id = input.attrIndex('id');
        const target = label.attrIndex('for');
        if (id >= 0) input.attrs?.splice(id, 1);
        if (target >= 0) label.attrs?.splice(target, 1);
        children[index] = label;
        children[index + 1] = input;
      }
    }
  });
  return engine;
}

const markdown = codeHighlighting(readingComponents(addReadingLists(addFootnotes(new MarkdownIt({ html: false, linkify: false, typographer: false })))));
const inspection = codeHighlighting(readingComponents(addReadingLists(useTableAlignment(addFootnotes(new MarkdownIt({ html: true }))))));
export const DIAGRAM_DIAGNOSTIC_MESSAGE = 'diagram exceeds limits or uses unsupported syntax or directives';

/** Distinguish explicit TeX delimiters from escaped text and inline code. */
function containsMathNotation(text: string): boolean {
  let dollar: { delimiter: string; start: number } | undefined;
  let tex: string | undefined;
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === '`') {
      const run = /^`+/.exec(text.slice(i))?.[0] ?? '`';
      const close = text.indexOf(run, i + run.length);
      if (close >= 0) { i = close + run.length - 1; continue; }
    }
    if (text[i] === '\\') {
      const next = text[i + 1];
      if (tex && next === tex) return true;
      if (next === '(' || next === '[') tex = next === '(' ? ')' : ']';
      i += 1;
      continue;
    }
    if (text[i] === '\n' && dollar?.delimiter === '$') dollar = undefined;
    if (text[i] !== '$') continue;
    const delimiter = text[i + 1] === '$' ? '$$' : '$';
    if (dollar?.delimiter === delimiter && i > dollar.start && (delimiter === '$$' || !/\s/.test(text[i - 1] ?? ''))) return true;
    const next = text[i + delimiter.length];
    dollar = next && (delimiter === '$$' || !/\s/.test(next)) ? { delimiter, start: i + delimiter.length } : undefined;
    i += delimiter.length - 1;
  }
  return false;
}

function diagnosticsForTokens(tokens: Token[]): { line: number | null; message: string }[] {
  let diagrams = 0;
  const diagnostics: { line: number | null; message: string }[] = [];
  for (const [index, token] of tokens.entries()) {
    const report = (message: string): void => { diagnostics.push({ line: token.map ? token.map[0] + 1 : null, message }); };
    if (token.type === 'inline' && containsMathNotation(token.content)) report('unsupported scientific notation: TeX math');
    if (token.type === 'reading_component_limit') report('reading component nesting exceeds limit');
    if (token.type === 'inline' && tokens[index - 1]?.type === 'paragraph_open') {
      if (/^={3}\s+["']/m.test(token.content)) report('unsupported documentation extension: content tabs');
      if (/^(?:!{3}|\?{3}\+?)\s+[A-Za-z][\w-]*/m.test(token.content)) report('unsupported documentation extension: admonitions');
    }
    if (token.type === 'html_block') {
      if (hasAuthoredControl(token.content)) report('authored form controls are not supported');
      const prose = htmlProse(token.content);
      const inline = markdown.parseInline(prose.text, {});
      const markdownSyntax = new Set(['strong_open', 'em_open', 's_open', 'code_inline', 'link_open', 'image']);
      if (prose.markdownAttribute || inline.some((item) => item.children?.some((child) => markdownSyntax.has(child.type)))) {
        report('Markdown inside HTML blocks is not yet supported');
      }
    }
    if (token.children?.some((child) => child.type === 'html_inline' && hasAuthoredControl(child.content))) {
      report('authored form controls are not supported');
    }
    if (isDiagram(token.type, token.info)) {
      diagrams += 1;
      if (diagrams > 20 || !isAdmittedDiagram(token.content)) {
        report(DIAGRAM_DIAGNOSTIC_MESSAGE);
      }
    }
  }
  return diagnostics;
}

const isDiagram = (type: string, info: string): boolean =>
  type === 'fence' && info.trim().split(/\s+/)[0]?.toLowerCase() === 'mermaid';

/** Render an isolated Markdown document without allowing authored HTML. */
export function renderMarkdown(source: string): string {
  const tokens = markdown.parse(source, {});
  collectHeadings(tokens);
  return renderTokens(tokens, markdown, false);
}

export interface MarkdownHeading { level: number; id: string; text: string; line: number | null }
export interface MarkdownReference { kind: 'link' | 'image' | 'media' | 'caption'; destination: string; line: number | null; origin: 'markdown' | 'html' }
export interface MarkdownBlock { kind: 'heading' | 'paragraph' | 'code' | 'diagram' | 'html'; line: number; endLine: number }

export interface CompiledMarkdown {
  heading: string | undefined;
  headings: MarkdownHeading[];
  references: MarkdownReference[];
  blocks: MarkdownBlock[];
  diagram: boolean;
  diagnostics: { line: number | null; message: string }[];
  html: string | undefined;
  searchText: string | undefined;
  markupError: Error | undefined;
}

/** Parse site Markdown once for diagnostics, page identity and sanitized output. */
export function compileSiteMarkdown(source: string): CompiledMarkdown {
  const tokens = inspection.parse(source, {});
  const headings = collectHeadings(tokens);
  const heading = headings.find((item) => item.level === 1)?.text || undefined;
  const diagram = tokens.some((token) => isDiagram(token.type, token.info));
  const diagnostics = diagnosticsForTokens(tokens);
  const references: MarkdownReference[] = [];
  const blocks: MarkdownBlock[] = [];
  for (const token of tokens) {
    const line = token.map ? token.map[0] + 1 : null;
    if (token.type === 'html_block') references.push(...authoredHtmlReferences(token.content, line));
    if (token.map) {
      const kind = token.type === 'heading_open' ? 'heading' : token.type === 'paragraph_open' ? 'paragraph'
        : isDiagram(token.type, token.info) ? 'diagram' : ['fence', 'code_block'].includes(token.type) ? 'code'
          : token.type === 'html_block' ? 'html' : undefined;
      if (kind) blocks.push({ kind, line: token.map[0] + 1, endLine: token.map[1] });
    }
    for (const child of token.children ?? []) {
      if (child.type === 'html_inline') references.push(...authoredHtmlReferences(child.content, null));
      const kind = child.type === 'link_open' ? 'link' : child.type === 'image' ? 'image' : undefined;
      const destination = kind === 'link' ? child.attrGet('href') : kind === 'image' ? child.attrGet('src') : null;
      if (kind && destination !== null) references.push({ kind, destination, line: token.content.includes('\n') ? null : line, origin: 'markdown' });
    }
  }
  let html: string | undefined;
  let markupError: Error | undefined;
  try { html = renderTokens(tokens, inspection, true); }
  catch (error: unknown) { markupError = error instanceof Error ? error : new Error(String(error)); }
  const searchText = html === undefined ? undefined : contentSearchText(html);
  return { heading, headings, references, blocks, diagram, diagnostics, html, searchText, markupError };
}

function collectHeadings(tokens: Token[]): MarkdownHeading[] {
  const slugger = new GithubSlugger();
  slugger.slug('bijux-main-content');
  const headings: MarkdownHeading[] = [];
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token?.type !== 'heading_open') continue;
    const inline = tokens[index + 1];
    const label = inline?.children?.filter((child) => child.type === 'text' || child.type === 'code_inline' || child.type === 'image')
      .map((child) => child.content).join('') ?? '';
    const id = slugger.slug(label) || slugger.slug('section');
    token.attrSet('id', id);
    headings.push({ level: Number(token.tag.slice(1)), id, text: label.trim(), line: token.map ? token.map[0] + 1 : null });
  }
  return headings;
}

function renderTokens(tokens: Token[], engine: MarkdownIt, admit: boolean): string {
  const result = engine.renderer.render(tokens, engine.options, {});
  return admit ? admitHtml(result) : result;
}
