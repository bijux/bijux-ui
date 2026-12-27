import { documentOutput } from '../navigation/routes.js';
import type { InspectionDiagnostic, InspectedDocument, InspectedInput } from './inspection.js';
import type { InspectedReference } from './reference-inventory.js';

export interface InspectedRoute {
  source: string;
  output: string | null;
  relativeRoute: string | null;
  status: 'candidate' | 'excluded' | 'hidden' | 'unsupported-path' | 'collision';
  parsed: boolean;
  diagnosticCodes: string[];
}

export interface InspectedResource {
  path: string;
  kind: 'asset' | 'unresolved' | 'symlink';
  scope: NonNullable<InspectedInput['scope']> | null;
  bytes: number;
  sha256: string | null;
  observedReferences: number;
  observedFrom: string[];
}

export interface InspectedSiteGraph {
  publicationScope: 'unresolved';
  referenceCoverage: 'observed-only';
  routes: InspectedRoute[];
  resources: InspectedResource[];
}

/** Record candidate routes and observed resource references without admitting a site. */
export function inventorySiteGraph(inputs: InspectedInput[], documents: InspectedDocument[], references: InspectedReference[], diagnostics: InspectionDiagnostic[]): InspectedSiteGraph {
  const parsed = new Set(documents.map((document) => document.path));
  const codes = new Map<string, Set<string>>();
  for (const diagnostic of diagnostics) {
    const previous = codes.get(diagnostic.path) ?? new Set<string>();
    previous.add(diagnostic.code);
    codes.set(diagnostic.path, previous);
  }
  const routes: InspectedRoute[] = inputs.filter((input) => input.kind === 'document').map((input) => {
    const parts = input.path.split('/');
    const excluded = input.scope === 'legacy-excluded';
    const hidden = parts.some((part) => part.startsWith('.'));
    const supported = parts.slice(0, -1).every((part) => /^[A-Za-z0-9_-]+$/.test(part)) && /^[A-Za-z0-9_-]+\.md$/.test(parts.at(-1) ?? '');
    const output = !excluded && !hidden && supported ? documentOutput(input.path) : null;
    const status = excluded ? 'excluded' : hidden ? 'hidden' : !supported ? 'unsupported-path' : 'candidate';
    return { source: input.path, output, relativeRoute: output === null ? null : output.slice(0, -'index.html'.length), status, parsed: parsed.has(input.path), diagnosticCodes: [...(codes.get(input.path) ?? [])].sort() };
  });
  const owners = new Map<string, InspectedRoute[]>();
  for (const route of routes) {
    if (route.output === null) continue;
    const key = route.output.toLowerCase();
    const previous = owners.get(key) ?? [];
    previous.push(route);
    owners.set(key, previous);
  }
  for (const group of owners.values()) if (group.length > 1) for (const route of group) route.status = 'collision';
  const observed = new Map<string, InspectedReference[]>();
  for (const reference of references) {
    if (reference.target === null) continue;
    const previous = observed.get(reference.target) ?? [];
    previous.push(reference);
    observed.set(reference.target, previous);
  }
  const resources = inputs.filter((input): input is InspectedInput & { kind: InspectedResource['kind'] } =>
    input.kind === 'asset' || input.kind === 'unresolved' || input.kind === 'symlink').map((input): InspectedResource => {
    const mentions = observed.get(input.path) ?? [];
    return { path: input.path, kind: input.kind, scope: input.scope ?? null, bytes: input.bytes, sha256: input.sha256,
      observedReferences: mentions.length, observedFrom: [...new Set(mentions.map((reference) => reference.source))].sort() };
  });
  return { publicationScope: 'unresolved', referenceCoverage: 'observed-only', routes, resources };
}
