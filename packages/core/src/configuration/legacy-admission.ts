import { analyzeLegacyConfiguration } from './legacy-analysis.js';
import type { NavigationItem } from './legacy-navigation.js';
import type { ConfiguredNavigation } from './navigation.js';

export interface LegacySource { path: string; sha256: string }

const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Admit only pinned, fully mapped legacy fields whose native values agree. */
export async function admitLegacyConfiguration(project: string, mapping: unknown, native: { title: string; source: string; navigation: ConfiguredNavigation[] }): Promise<LegacySource[]> {
  if (!record(mapping) || Object.keys(mapping).some((key) => key !== 'sources' && key !== 'mode') || mapping.mode !== 'native' || !Array.isArray(mapping.sources) || !mapping.sources.length || mapping.sources.length > 11) {
    throw new Error('legacy mapping requires native mode and an ordered list of source identities');
  }
  const expected: LegacySource[] = mapping.sources.map((item: unknown) => {
    if (!record(item) || Object.keys(item).sort().join(',') !== 'path,sha256' || typeof item.path !== 'string' || typeof item.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(item.sha256)) {
      throw new Error('legacy mapping requires source paths and SHA-256 values');
    }
    return { path: item.path, sha256: item.sha256 };
  });
  const analysis = await analyzeLegacyConfiguration(project);
  if (JSON.stringify(expected) !== JSON.stringify(analysis.sources)) throw new Error('legacy mapping source identities are stale');
  const unsupported = analysis.fields.filter((field) => !['/site_name', '/docs_dir', '/nav'].includes(field.path));
  if (unsupported.length) throw new Error(`legacy mapping has unsupported fields: ${unsupported.map((field) => field.path).join(', ')}`);
  const title = analysis.fields.find((field) => field.path === '/site_name')?.value;
  const source = analysis.fields.find((field) => field.path === '/docs_dir')?.value ?? 'docs';
  if (typeof title !== 'string' || title !== native.title || source !== native.source) throw new Error('legacy mapping title or source differs from native settings');
  if (analysis.navigationIntent.diagnostics.length) throw new Error('legacy navigation contains unresolved intent');
  const convert = (items: NavigationItem[]): ConfiguredNavigation[] => items.map((item): ConfiguredNavigation => {
    if (item.kind === 'section') return { label: item.label, children: convert(item.children) };
    if (item.label === null) throw new Error('legacy navigation without an explicit label is unsupported');
    return { label: item.label, page: item.destination };
  });
  const nav = analysis.navigationIntent.navigation ? convert(analysis.navigationIntent.navigation.entries) : [];
  if (JSON.stringify(nav) !== JSON.stringify(native.navigation)) throw new Error('legacy navigation differs from native settings');
  return expected;
}
