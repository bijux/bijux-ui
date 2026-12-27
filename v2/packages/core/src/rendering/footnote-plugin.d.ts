declare module 'markdown-it-footnote' {
  import type MarkdownIt from 'markdown-it';
  const footnote: (renderer: MarkdownIt) => void;
  export default footnote;
}
