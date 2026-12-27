const characters = '[\\p{L}\\p{N}\\p{Pd} ,._:/()?+]';
const quoted = `"(?:${characters}|<[A-Za-z0-9_-]{1,60}>){1,200}"`;
const plain = `${characters}{1,200}`;
const node = `[A-Za-z][A-Za-z0-9_]*(?:\\[(?:${quoted}|${plain})\\]|\\{${quoted}\\})?`;
const standaloneNode = new RegExp(`^${node}$`, 'u');
const subgraph = new RegExp(`^subgraph\\s+[A-Za-z][A-Za-z0-9_]*(?:\\[(?:${quoted}|${plain})\\])?$`, 'u');
const edge = new RegExp(`^${node}\\s*(?:-->\\|${plain}\\||-->|---|-\\.\\s*(?:${quoted}|${plain})\\s*\\.->)\\s*${node}$`, 'u');

/** Admit only the bounded flowchart subset supported by the browser renderer. */
export function isAdmittedDiagram(source: string): boolean {
  if (source.length > 50_000) return false;
  if (/"\s*<[A-Za-z0-9_-]{1,60}>\s*"/.test(source)) return false;
  for (const match of source.matchAll(/"([^"\r\n]*)"/g)) {
    if ([...(match[1] ?? '')].length > 200) return false;
  }
  const lines = source.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const heading = lines[0] ?? '';
  const statements = lines.slice(1);
  if (!/^(?:graph|flowchart)\s+(?:LR|RL|TB|TD|BT)$/.test(heading) || statements.length === 0 || statements.length > 500) return false;
  const nonEmptyGroups: boolean[] = [];
  for (const statement of statements) {
    if (statement === 'end') {
      if (!nonEmptyGroups.pop()) return false;
    } else if (subgraph.test(statement)) {
      if (nonEmptyGroups.length >= 5) return false;
      if (nonEmptyGroups.length) nonEmptyGroups[nonEmptyGroups.length - 1] = true;
      nonEmptyGroups.push(false);
    } else {
      if (!edge.test(statement) && !standaloneNode.test(statement)) return false;
      if (nonEmptyGroups.length) nonEmptyGroups[nonEmptyGroups.length - 1] = true;
    }
  }
  return nonEmptyGroups.length === 0;
}
