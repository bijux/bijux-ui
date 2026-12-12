import MarkdownIt from 'markdown-it';

const markdown = new MarkdownIt({ html: false, linkify: false, typographer: false });

/** Render an isolated Markdown document without allowing authored HTML. */
export function renderMarkdown(source: string): string {
  return markdown.render(source);
}
