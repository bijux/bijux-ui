import type MarkdownIt from 'markdown-it';
import type StateBlock from 'markdown-it/lib/rules_block/state_block.mjs';

interface Header { kind: 'callout' | 'disclosure' | 'tab'; name: string; title: string; expanded: boolean }

function header(state: StateBlock, line: number): Header | undefined {
  const begin = (state.bMarks[line] ?? 0) + (state.tShift[line] ?? 0);
  const text = state.src.slice(begin, state.eMarks[line]);
  const tab = /^===\s+"([^"\n]+)"\s*$/.exec(text);
  if (tab) return { kind: 'tab', name: 'tab', title: tab[1] ?? '', expanded: true };
  const match = /^(!!!|\?\?\?\+?)\s+([A-Za-z][A-Za-z0-9_-]*)(?:\s+"([^"\n]*)")?\s*$/.exec(text);
  if (!match) return undefined;
  const name = (match[2] ?? '').toLowerCase();
  const title = match[3] ?? (name.charAt(0).toUpperCase() + name.slice(1));
  if (match[1] !== '!!!' && !title) return undefined;
  return { kind: match[1] === '!!!' ? 'callout' : 'disclosure', name, title, expanded: match[1] === '???+' };
}

function bodyEnd(state: StateBlock, first: number, end: number, indent: number): number {
  let line = first;
  while (line < end) {
    const empty = (state.bMarks[line] ?? 0) + (state.tShift[line] ?? 0) >= (state.eMarks[line] ?? 0);
    if (!empty && (state.sCount[line] ?? 0) < indent) break;
    line += 1;
  }
  return line;
}

function title(state: StateBlock, value: string, line: number, tag: 'p' | 'summary'): void {
  const open = state.push('reading_title_open', tag, 1);
  open.attrSet('class', 'reading-component-title');
  open.map = [line, line + 1];
  const text = state.push('inline', '', 0);
  text.content = value;
  text.map = [line, line + 1];
  text.children = [];
  state.push('reading_title_close', tag, -1);
}

function body(state: StateBlock, first: number, last: number, indent: number): void {
  const previousIndent = state.blkIndent;
  const previousMax = state.lineMax;
  state.blkIndent = indent;
  state.lineMax = last;
  try { state.md.block.tokenize(state, first, last); }
  finally { state.blkIndent = previousIndent; state.lineMax = previousMax; }
}

/** Parse bounded indented reading components without executing authored content. */
export function readingComponents(engine: MarkdownIt): MarkdownIt {
  engine.renderer.rules.reading_component_limit = () => { throw new Error('reading component nesting exceeds limit'); };
  engine.block.ruler.before('fence', 'reading_components', (state, start, end, silent) => {
    if ((state.sCount[start] ?? 0) - state.blkIndent >= 4) return false;
    const first = header(state, start);
    if (!first) return false;
    if (state.level >= 40) {
      if (!silent) {
        const limit = state.push('reading_component_limit', '', 0);
        limit.map = [start, start + 1];
        state.line = start + 1;
      }
      return true;
    }
    const indent = (state.sCount[start] ?? 0) + 4;
    const initialEnd = bodyEnd(state, start + 1, end, indent);
    if (silent) return true;
    const wrapper = state.push('reading_component_open', 'div', 1);
    wrapper.attrSet('class', first.kind === 'tab' ? 'reading-tabs' : `reading-callout reading-callout-${first.name}`);
    wrapper.map = [start, initialEnd];
    let current: Header | undefined = first;
    let line = start;
    while (current) {
      const stop = bodyEnd(state, line + 1, end, indent);
      if (current.kind === 'callout') {
        if (current.title) title(state, current.title, line, 'p');
        body(state, line + 1, stop, indent);
      } else {
        const open = state.push('reading_details_open', 'details', 1);
        if (current.expanded) open.attrSet('open', '');
        title(state, current.title, line, 'summary');
        body(state, line + 1, stop, indent);
        state.push('reading_details_close', 'details', -1);
      }
      line = stop;
      if (first.kind !== 'tab' || line >= end) break;
      const next = header(state, line);
      if (next?.kind !== 'tab' || (state.sCount[line] ?? 0) !== indent - 4) break;
      current = next;
    }
    state.push('reading_component_close', 'div', -1);
    wrapper.map = [start, line];
    state.line = line;
    return true;
  }, { alt: ['paragraph', 'reference', 'blockquote', 'list'] });
  return engine;
}
