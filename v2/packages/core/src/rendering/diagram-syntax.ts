const characters = '[\\p{L}\\p{N}\\p{Pd} ,._:/()?+]';
export const DIAGRAM_LIMITS = { maxTextSize: 50_000, maxStatements: 500, maxEdges: 500 } as const;
const quoted = `"(?:${characters}|<br\\/>|<[A-Za-z0-9_-]{1,60}>){1,200}"`;
const plain = `${characters}{1,200}`;
const node = `[A-Za-z][A-Za-z0-9_]*(?:\\[(?:${quoted}|${plain})\\]|\\{(?:${quoted}|${plain})\\})?`;
const standaloneNode = new RegExp(`^${node}$`, 'u');
const subgraph = new RegExp(`^subgraph\\s+[A-Za-z][A-Za-z0-9_]*(?:\\[(?:${quoted}|${plain})\\])?$`, 'u');
const edge = new RegExp(`^${node}\\s*(?:-->\\|(?:${quoted}|${plain})\\||<-->|-->|---|--\\s+(?:${quoted}|${plain})\\s+-->|-\\.\\s*(?:${quoted}|${plain})\\s*\\.->)\\s*${node}$`, 'u');
const chain = new RegExp(`^${node}(?:\\s*-->\\s*${node}){2,}$`, 'u');
const chainNodes = new RegExp(node, 'gu');
const identifier = '[A-Za-z][A-Za-z0-9_]{0,63}';
const participant = new RegExp(`^participant\\s+(${identifier})(?:\\s+as\\s+${plain})?$`, 'u');
const message = new RegExp(`^(${identifier})\\s*(?:-->>|->>)\\s*(${identifier})\\s*:\\s*${plain}$`, 'u');
const transition = new RegExp(`^(${identifier}|\\[\\*\\])\\s*-->\\s*(${identifier}|\\[\\*\\])(?:\\s*:\\s*${plain})?$`, 'u');

function simpleSequence(statements: string[]): boolean {
  const names = new Set<string>();
  let messages = 0;
  for (const statement of statements) {
    const declaration = participant.exec(statement);
    if (declaration?.[1]) {
      if (messages || names.has(declaration[1])) return false;
      names.add(declaration[1]);
      continue;
    }
    const arrow = message.exec(statement);
    if (!arrow?.[1] || !arrow[2] || !names.has(arrow[1]) || !names.has(arrow[2])) return false;
    messages += 1;
  }
  return messages > 0 && messages <= DIAGRAM_LIMITS.maxEdges;
}

function simpleState(statements: string[]): boolean {
  return statements.length > 0 && statements.length <= DIAGRAM_LIMITS.maxEdges && statements.every((statement) => {
    const arrow = transition.exec(statement);
    return !!arrow?.[1] && !!arrow[2] && !(arrow[1] === '[*]' && arrow[2] === '[*]');
  });
}

/** Admit only bounded diagram forms supported by the browser renderer. */
export function isAdmittedDiagram(source: string): boolean {
  if (source.length > DIAGRAM_LIMITS.maxTextSize) return false;
  if (/"\s*<[A-Za-z0-9_-]{1,60}>\s*"/.test(source)) return false;
  for (const match of source.matchAll(/"([^"\r\n]*)"/g)) {
    const label = match[1] ?? '';
    if ([...label].length > 200 || label.split('<br/>').some((part) => !part.trim())) return false;
  }
  const lines = source.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const heading = lines[0] ?? '';
  const statements = lines.slice(1);
  if (statements.length === 0 || statements.length > DIAGRAM_LIMITS.maxStatements) return false;
  if (heading === 'sequenceDiagram') return simpleSequence(statements);
  if (heading === 'stateDiagram-v2') return simpleState(statements);
  if (!/^(?:graph|flowchart)\s+(?:LR|RL|TB|TD|BT)$/.test(heading)) return false;
  const nonEmptyGroups: boolean[] = [];
  let edges = 0;
  for (const statement of statements) {
    if (statement === 'end') {
      if (!nonEmptyGroups.pop()) return false;
    } else if (subgraph.test(statement)) {
      if (nonEmptyGroups.length >= 5) return false;
      if (nonEmptyGroups.length) nonEmptyGroups[nonEmptyGroups.length - 1] = true;
      nonEmptyGroups.push(false);
    } else {
      if (chain.test(statement)) edges += (statement.match(chainNodes) ?? []).length - 1;
      else if (edge.test(statement)) edges += 1;
      else if (!standaloneNode.test(statement)) return false;
      if (edges > DIAGRAM_LIMITS.maxEdges) return false;
      if (nonEmptyGroups.length) nonEmptyGroups[nonEmptyGroups.length - 1] = true;
    }
  }
  return nonEmptyGroups.length === 0;
}
