import MarkdownIt from 'markdown-it';
import footnote from 'markdown-it-footnote';
import GithubSlugger from 'github-slugger';
import { admitHtml } from './safe-html.js';
import { isAdmittedDiagram } from './diagram-syntax.js';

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

const markdown = addFootnotes(new MarkdownIt({ html: false, linkify: false, typographer: false }));
const inspection = useTableAlignment(addFootnotes(new MarkdownIt({ html: true })));
/** Locate known unsupported site constructs while preserving code-fence boundaries. */
export function siteMarkdownDiagnostics(source: string): { line: number | null; message: string }[] {
  const tokens = inspection.parse(source, {});
  let diagrams = 0;
  const diagnostics: { line: number | null; message: string }[] = [];
  for (const [index, token] of tokens.entries()) {
    const report = (message: string): void => { diagnostics.push({ line: token.map ? token.map[0] + 1 : null, message }); };
    if (token.type === 'inline' && tokens[index - 1]?.type === 'paragraph_open') {
      if (/^={3}\s+["']/m.test(token.content)) report('unsupported documentation extension: content tabs');
      if (/^(?:!{3}|\?{3}\+?)\s+[A-Za-z][\w-]*/m.test(token.content)) report('unsupported documentation extension: admonitions');
    }
    if (token.type === 'html_block' && /(?:\*\*|__|`|!?\[[^\]]+\]\()/.test(token.content)) {
      report('Markdown inside HTML blocks is not yet supported');
    }
    if (isDiagram(token.type, token.info)) {
      diagrams += 1;
      if (diagrams > 20 || !isAdmittedDiagram(token.content)) {
        report('diagram exceeds limits or uses unsupported syntax or directives');
      }
    }
  }
  return diagnostics;
}

/** Refuse known site features that would otherwise be rendered incorrectly. */
export function validateSiteMarkdown(source: string): void {
  const first = siteMarkdownDiagnostics(source)[0];
  if (first) throw new Error(first.message);
}

const isDiagram = (type: string, info: string): boolean =>
  type === 'fence' && info.trim().split(/\s+/)[0]?.toLowerCase() === 'mermaid';

export function hasDiagrams(source: string): boolean {
  return inspection.parse(source, {}).some((token) => isDiagram(token.type, token.info));
}

/** Use the first level-one heading as a plain-text page label when available. */
export function firstHeading(source: string): string | undefined {
  const tokens = inspection.parse(source, {});
  const index = tokens.findIndex((token) => token.type === 'heading_open' && token.tag === 'h1');
  if (index < 0) return undefined;
  const label = tokens[index + 1]?.children?.filter((child) => child.type === 'text' || child.type === 'code_inline' || child.type === 'image')
    .map((child) => child.content).join('').trim();
  return label || undefined;
}

/** Render an isolated Markdown document without allowing authored HTML. */
export function renderMarkdown(source: string): string {
  return render(source, markdown, false);
}

/** Render admitted site markup after checking the sanitizer's effective output. */
export function renderSiteMarkdown(source: string): string {
  return render(source, inspection, true);
}

function render(source: string, engine: MarkdownIt, admit: boolean): string {
  const tokens = engine.parse(source, {});
  const slugger = new GithubSlugger();
  slugger.slug('bijux-main-content');
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token?.type !== 'heading_open') continue;
    const inline = tokens[index + 1];
    const label = inline?.children?.filter((child) => child.type === 'text' || child.type === 'code_inline' || child.type === 'image')
      .map((child) => child.content).join('') ?? '';
    token.attrSet('id', slugger.slug(label) || slugger.slug('section'));
  }
  const result = engine.renderer.render(tokens, engine.options, {});
  return admit ? admitHtml(result) : result;
}
