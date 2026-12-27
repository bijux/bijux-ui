import type MarkdownIt from 'markdown-it';
import hljs from 'highlight.js';

const maxHighlightedBytes = 65_536;

/** Highlight known fenced languages at build time; preserve plain code on fallback. */
export function codeHighlighting(engine: MarkdownIt): MarkdownIt {
  const original = engine.renderer.rules.fence;
  if (!original) throw new Error('Markdown fence renderer is unavailable');
  engine.renderer.rules.fence = (tokens, index, options, env, renderer) => {
    const token = tokens[index];
    if (!token) throw new Error('Markdown fence token is missing');
    const language = engine.utils.unescapeAll(token.info).trim().split(/\s+/)[0]?.toLowerCase() ?? '';
    const plain = !language || ['text', 'plaintext', 'plain', 'mermaid'].includes(language);
    let highlighted = '';
    let fallback = false;
    if (!plain) {
      if (new TextEncoder().encode(token.content).length > maxHighlightedBytes || !hljs.getLanguage(language)) fallback = true;
      else {
        try { highlighted = hljs.highlight(token.content, { language, ignoreIllegals: true }).value; }
        catch { fallback = true; }
      }
    }
    const rendered = original(tokens, index, { ...options, highlight: () => highlighted }, env, renderer);
    return fallback ? `<p class="code-fallback">Code is shown without syntax highlighting.</p>\n${rendered}` : rendered;
  };
  return engine;
}
