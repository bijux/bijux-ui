import { readFile } from 'node:fs/promises';
import type { InspectedRoute, InspectedResource, InspectedSiteGraph } from '../packages/core/dist/index.js';

type Diagnostic = { code: string; path: string; line: number | null; message: string };
type Reference = { source: string; kind: string; destination: string; origin: string; line: number | null; status: string; target: string | null };
type CorpusReport = { revision: string; inspection: { schema: number; source: string; fingerprint: string; diagnostics: Diagnostic[]; references: Reference[]; graph?: InspectedSiteGraph } };

function report(value: unknown): CorpusReport {
  if (typeof value !== 'object' || value === null || !('revision' in value) || !('inspection' in value)) throw new Error('invalid corpus report');
  const candidate = value as CorpusReport;
  const inspection: unknown = candidate.inspection;
  if (typeof candidate.revision !== 'string' || !/^[0-9a-f]{40}$/.test(candidate.revision) || typeof inspection !== 'object' || inspection === null
      || candidate.inspection.schema !== 1 || typeof candidate.inspection.source !== 'string'
      || typeof candidate.inspection.fingerprint !== 'string' || !/^[0-9a-f]{64}$/.test(candidate.inspection.fingerprint)
      || !Array.isArray(candidate.inspection.diagnostics) || !Array.isArray(candidate.inspection.references)) throw new Error('invalid corpus report identity or inventory');
  for (const entry of candidate.inspection.diagnostics) {
    if (typeof entry !== 'object' || entry === null || typeof entry.code !== 'string' || typeof entry.path !== 'string' || typeof entry.message !== 'string'
        || !(entry.line === null || (Number.isSafeInteger(entry.line) && entry.line > 0))) throw new Error('invalid diagnostic');
  }
  for (const entry of candidate.inspection.references) {
    if (typeof entry !== 'object' || entry === null || typeof entry.source !== 'string' || typeof entry.kind !== 'string' || typeof entry.destination !== 'string'
        || typeof entry.origin !== 'string' || typeof entry.status !== 'string' || !(entry.target === null || typeof entry.target === 'string')
        || !(entry.line === null || (Number.isSafeInteger(entry.line) && entry.line > 0))) throw new Error('invalid reference');
  }
  const graph = candidate.inspection.graph;
  if (graph !== undefined) {
    if (typeof graph !== 'object' || graph === null || graph.publicationScope !== 'unresolved' || graph.referenceCoverage !== 'observed-only'
        || !Array.isArray(graph.routes) || !Array.isArray(graph.resources)) throw new Error('invalid site graph');
    for (const entry of graph.routes) {
      if (typeof entry !== 'object' || entry === null || typeof entry.source !== 'string' || !(entry.output === null || typeof entry.output === 'string')
          || !(entry.relativeRoute === null || typeof entry.relativeRoute === 'string') || !['candidate', 'excluded', 'hidden', 'unsupported-path', 'collision'].includes(entry.status)
          || typeof entry.parsed !== 'boolean' || !Array.isArray(entry.diagnosticCodes) || !entry.diagnosticCodes.every((code) => typeof code === 'string')) throw new Error('invalid graph route');
    }
    for (const entry of graph.resources) {
      if (typeof entry !== 'object' || entry === null || typeof entry.path !== 'string' || !['asset', 'unresolved', 'symlink'].includes(entry.kind)
          || !(entry.scope === null || entry.scope === 'legacy-excluded' || entry.scope === 'unresolved')
          || !Number.isSafeInteger(entry.bytes) || entry.bytes < 0 || !(entry.sha256 === null || (typeof entry.sha256 === 'string' && /^[0-9a-f]{64}$/.test(entry.sha256)))
          || !Number.isSafeInteger(entry.observedReferences) || entry.observedReferences < 0 || !Array.isArray(entry.observedFrom)
          || !entry.observedFrom.every((source) => typeof source === 'string')) throw new Error('invalid graph resource');
    }
  }
  return candidate;
}

function counts<T>(items: T[], key: (item: T) => string): Map<string, number> {
  const result = new Map<string, number>();
  for (const item of items) { const id = key(item); result.set(id, (result.get(id) ?? 0) + 1); }
  return result;
}

function difference(before: Map<string, number>, after: Map<string, number>): { identity: string; before: number; after: number }[] {
  return [...new Set([...before.keys(), ...after.keys()])].sort().flatMap((identity) => {
    const previous = before.get(identity) ?? 0;
    const current = after.get(identity) ?? 0;
    return previous === current ? [] : [{ identity, before: previous, after: current }];
  });
}

const [beforePath, afterPath] = process.argv.slice(2);
if (!beforePath || !afterPath || process.argv.length !== 4) throw new Error('Usage: node tooling/compare-corpus.ts <before.json> <after.json>');
const before = report(JSON.parse(await readFile(beforePath, 'utf8')) as unknown);
const after = report(JSON.parse(await readFile(afterPath, 'utf8')) as unknown);
if (before.revision !== after.revision || before.inspection.source !== after.inspection.source || before.inspection.fingerprint !== after.inspection.fingerprint) {
  throw new Error('corpus reports do not describe the same pinned inputs');
}
const diagnosticKey = (item: Diagnostic): string => JSON.stringify([item.code, item.path, item.line, item.message]);
const referenceKey = (item: Reference): string => JSON.stringify([item.source, item.kind, item.destination, item.origin, item.line, item.status, item.target]);
const routeKey = (item: InspectedRoute): string => JSON.stringify([item.source, item.output, item.relativeRoute, item.status, item.parsed, item.diagnosticCodes]);
const resourceKey = (item: InspectedResource): string => JSON.stringify([item.path, item.kind, item.scope, item.bytes, item.sha256, item.observedReferences, item.observedFrom]);
const beforeGraph = before.inspection.graph;
const afterGraph = after.inspection.graph;
const result = {
  revision: before.revision,
  fingerprint: before.inspection.fingerprint,
  diagnostics: difference(counts(before.inspection.diagnostics, diagnosticKey), counts(after.inspection.diagnostics, diagnosticKey)),
  references: difference(counts(before.inspection.references, referenceKey), counts(after.inspection.references, referenceKey)),
  graph: beforeGraph && afterGraph ? {
    routes: difference(counts(beforeGraph.routes, routeKey), counts(afterGraph.routes, routeKey)),
    resources: difference(counts(beforeGraph.resources, resourceKey), counts(afterGraph.resources, resourceKey)),
  } : null,
};
process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
