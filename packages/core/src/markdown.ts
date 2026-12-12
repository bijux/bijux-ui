import MarkdownIt from 'markdown-it';
import GithubSlugger from 'github-slugger';

const markdown = new MarkdownIt({ html: false, linkify: false, typographer: false });
const inspection = new MarkdownIt({ html: true });

/** Refuse known site features that would otherwise be rendered incorrectly. */
export function validateSiteMarkdown(source: string): void {
  if (/^\uFEFF?---\s*\r?\n[\s\S]*?\r?\n---\s*(?:\r?\n|$)/.test(source)) {
    throw new Error('YAML front matter is not yet supported');
  }
  const tokens = inspection.parse(source, {});
  for (const token of tokens) {
    if (token.type === 'html_block' || token.children?.some((child) => child.type === 'html_inline')) {
      throw new Error('authored HTML is not yet supported in sites');
    }
    if (token.type === 'fence' && token.info.trim().split(/\s+/)[0]?.toLowerCase() === 'mermaid') {
      throw new Error('Mermaid diagrams are not yet supported');
    }
  }
}

/** Render an isolated Markdown document without allowing authored HTML. */
export function renderMarkdown(source: string): string {
  const tokens = markdown.parse(source, {});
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
  return markdown.renderer.render(tokens, markdown.options, {});
}
