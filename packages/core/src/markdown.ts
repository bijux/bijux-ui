import MarkdownIt from 'markdown-it';
import footnote from 'markdown-it-footnote';
import GithubSlugger from 'github-slugger';
import { admitHtml } from './safe-html.js';
import { isAdmittedDiagram } from './diagram-syntax.js';

const markdown = new MarkdownIt({ html: false, linkify: false, typographer: false }).use(footnote);
const inspection = new MarkdownIt({ html: true }).use(footnote);
/** Refuse known site features that would otherwise be rendered incorrectly. */
export function validateSiteMarkdown(source: string): void {
  const tokens = inspection.parse(source, {});
  let diagrams = 0;
  for (const [index, token] of tokens.entries()) {
    if (token.type === 'inline' && tokens[index - 1]?.type === 'paragraph_open') {
      if (/^={3}\s+["']/m.test(token.content)) throw new Error('unsupported documentation extension: content tabs');
      if (/^(?:!{3}|\?{3}\+?)\s+[A-Za-z][\w-]*/m.test(token.content)) throw new Error('unsupported documentation extension: admonitions');
    }
    if (token.type === 'html_block' && /(?:\*\*|__|`|!?\[[^\]]+\]\()/.test(token.content)) {
      throw new Error('Markdown inside HTML blocks is not yet supported');
    }
    if (isDiagram(token.type, token.info)) {
      diagrams += 1;
      if (diagrams > 20 || !isAdmittedDiagram(token.content)) {
        throw new Error('diagram exceeds limits or uses unsupported syntax or directives');
      }
    }
  }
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
