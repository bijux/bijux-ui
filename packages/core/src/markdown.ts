import MarkdownIt from 'markdown-it';
import GithubSlugger from 'github-slugger';
import { admitHtml } from './safe-html.js';

const markdown = new MarkdownIt({ html: false, linkify: false, typographer: false });
const inspection = new MarkdownIt({ html: true });

/** Refuse known site features that would otherwise be rendered incorrectly. */
export function validateSiteMarkdown(source: string): void {
  const tokens = inspection.parse(source, {});
  for (const token of tokens) {
    if (token.type === 'html_block' && /(?:\*\*|__|`|!?\[[^\]]+\]\()/.test(token.content)) {
      throw new Error('Markdown inside HTML blocks is not yet supported');
    }
    if (isDiagram(token.type, token.info)) {
      const lines = token.content.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
      const heading = lines[0] ?? '';
      const edges = lines.slice(1);
      if (token.content.length > 50_000 || !/^(?:graph|flowchart)\s+(?:LR|RL|TB|TD|BT)$/.test(heading)
          || edges.length === 0 || edges.length > 500
          || edges.some((line) => !/^[A-Za-z][A-Za-z0-9_]*\s*(?:-->|---)\s*[A-Za-z][A-Za-z0-9_]*$/.test(line))) {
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
