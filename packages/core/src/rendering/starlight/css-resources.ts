import { ident, string, tokenize, tokenTypes, url } from 'css-tree';
import { parseFragment, type DefaultTreeAdapterTypes } from 'parse5';

function safeSvgData(reference: string): boolean {
  const match = /^data:image\/svg\+xml(;base64)?,(.*)$/s.exec(reference);
  if (!match || !match[2] || match[2].length > 65_536) return false;
  let text: string;
  try {
    if (match[1]) {
      if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(match[2])) return false;
      text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(match[2], 'base64'));
    } else text = decodeURIComponent(match[2]);
  } catch { return false; }
  const fragment = parseFragment(text);
  let roots = 0;
  const allowed = new Set(['svg', 'path', 'rect', 'circle']);
  function visit(node: DefaultTreeAdapterTypes.Node, depth: number): boolean {
    if ('tagName' in node) {
      if (!allowed.has(node.tagName) || depth > 5) return false;
      if (depth === 0) { if (node.tagName !== 'svg') return false; roots++; }
      for (const { name, value } of node.attrs) {
        if (name === 'xmlns') { if (value !== 'http://www.w3.org/2000/svg') return false; }
        else if (name === 'd') { if (!/^[MmLlHhVvCcSsQqTtAaZzEe0-9+.,\s-]+$/.test(value)) return false; }
        else if (name === 'fill' || name === 'stroke') { if (!/^(?:none|currentColor|#[0-9a-fA-F]{3,8}|[A-Za-z]+)$/.test(value)) return false; }
        else if (['width', 'height', 'x', 'y', 'rx', 'ry', 'cx', 'cy', 'r', 'stroke-width'].includes(name)) { if (!/^[0-9.]+(?:px|em|%)?$/.test(value)) return false; }
        else if (name === 'viewBox') { if (!/^[0-9+.,\s-]+$/.test(value)) return false; }
        else if (name === 'preserveAspectRatio' || name === 'stroke-linecap' || name === 'stroke-linejoin') { if (!/^[A-Za-z ]+$/.test(value)) return false; }
        else return false;
      }
      return node.childNodes.every((child) => visit(child, depth + 1));
    }
    return node.nodeName === '#text' && 'value' in node && !node.value.trim();
  }
  return fragment.childNodes.every((child) => visit(child, 0)) && roots === 1;
}

/** Extract CSS URL tokens and reject unsupported forms that can initiate requests. */
export function cssResourceReferences(css: string): string[] {
  if (Buffer.byteLength(css, 'utf8') > 10_485_760) throw new Error('stylesheet exceeds size limit');
  const tokens: { type: number; value: string }[] = [];
  tokenize(css, (type, start, end) => {
    if (tokens.length >= 1_000_000) throw new Error('stylesheet exceeds token limit');
    tokens.push({ type, value: css.slice(start, end) });
  });
  const references: string[] = [];
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index]!;
    if (token.type === tokenTypes.BadUrl || token.type === tokenTypes.BadString) throw new Error('invalid stylesheet resource syntax');
    if (token.type === tokenTypes.AtKeyword && ident.decode(token.value.slice(1)).toLowerCase() === 'import') throw new Error('stylesheet imports are not supported');
    let reference: string | undefined;
    if (token.type === tokenTypes.Url) reference = url.decode(token.value);
    if (token.type === tokenTypes.Function) {
      const name = ident.decode(token.value.slice(0, -1)).toLowerCase();
      if (['image-set', '-webkit-image-set', 'image', 'cross-fade', '-webkit-cross-fade', 'expression'].includes(name)) throw new Error('unsupported stylesheet resource function');
      if (name === 'url') {
        let next = index + 1;
        while (tokens[next]?.type === tokenTypes.WhiteSpace || tokens[next]?.type === tokenTypes.Comment) next++;
        const quoted = tokens[next];
        if (quoted?.type !== tokenTypes.String) throw new Error('unsupported stylesheet URL syntax');
        next++;
        while (tokens[next]?.type === tokenTypes.WhiteSpace || tokens[next]?.type === tokenTypes.Comment) next++;
        if (tokens[next]?.type !== tokenTypes.RightParenthesis) throw new Error('unsupported stylesheet URL syntax');
        reference = string.decode(quoted.value);
        index = next;
      }
    }
    if (reference !== undefined) {
      if (reference.startsWith('data:')) { if (!safeSvgData(reference)) throw new Error('unsafe embedded stylesheet image'); }
      else references.push(reference);
    }
  }
  return references;
}
