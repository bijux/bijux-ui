import MarkdownIt from 'markdown-it';
import GithubSlugger from 'github-slugger';

const markdown = new MarkdownIt({ html: false, linkify: false, typographer: false });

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
