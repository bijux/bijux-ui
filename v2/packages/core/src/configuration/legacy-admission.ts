import { analyzeLegacyConfiguration } from './legacy-analysis.js';
import { nativeNavigationIntent } from './legacy-navigation.js';
import type { ConfiguredNavigation } from './navigation.js';
import { siteIdentity, type SiteIdentity } from './identity.js';
import type { Value } from './legacy-analysis.js';
import { legacyExclusions, type PublicationScope } from './scope.js';
import { configuredRedirects, type ConfiguredRedirect } from './redirects.js';

export interface LegacySource { path: string; sha256: string }

const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Admit only pinned, fully mapped legacy fields whose native values agree. */
export async function admitLegacyConfiguration(project: string, mapping: unknown, native: { title: string; source: string; basePath: string; navigation: ConfiguredNavigation[]; identity: SiteIdentity; scope: PublicationScope; redirects: ConfiguredRedirect[] }): Promise<LegacySource[]> {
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
  const supported = ['/site_name', '/docs_dir', '/nav', '/site_url', '/site_description', '/site_author', '/repo_url', '/repo_name', '/edit_uri', '/exclude_docs', '/plugins'];
  const unsupported = analysis.fields.filter((field) => !supported.includes(field.path));
  if (unsupported.length) throw new Error(`legacy mapping has unsupported fields: ${unsupported.map((field) => field.path).join(', ')}`);
  const title = analysis.fields.find((field) => field.path === '/site_name')?.value;
  const source = analysis.fields.find((field) => field.path === '/docs_dir')?.value ?? 'docs';
  if (typeof title !== 'string' || title !== native.title || source !== native.source) throw new Error('legacy mapping title or source differs from native settings');
  const field = (name: string): Value | undefined => analysis.fields.find((item) => item.path === name)?.value;
  if (JSON.stringify(legacyExclusions(field('/exclude_docs'))) !== JSON.stringify(native.scope.exclude)) throw new Error('legacy exclusions differ from native settings');
  const declaredSiteUrl = field('/site_url');
  if (declaredSiteUrl !== undefined) {
    let value: unknown = declaredSiteUrl;
    if (record(value) && Array.isArray(value.$environment)) {
      const [name, fallback] = value.$environment;
      if (typeof name !== 'string' || !/^[A-Z_][A-Z0-9_]*$/.test(name) || (fallback !== undefined && typeof fallback !== 'string')) throw new Error('legacy site URL environment descriptor is unsupported');
      value = process.env[name] ?? fallback;
    }
    if (typeof value !== 'string') throw new Error('legacy site URL is unavailable');
    const normalized = siteIdentity({ site_url: value }, native.basePath, 'legacy identity').siteUrl;
    if (normalized !== native.identity.siteUrl) throw new Error('legacy site URL differs from native settings');
  }
  const pairs: [string, string | undefined][] = [
    ['/site_description', native.identity.description], ['/site_author', native.identity.author],
    ['/repo_name', native.identity.repositoryName], ['/edit_uri', native.identity.editPath],
  ];
  for (const [name, expectedValue] of pairs) {
    const actual = field(name);
    if (actual !== undefined && (typeof actual !== 'string' || actual !== expectedValue)) throw new Error(`legacy ${name.slice(1)} differs from native settings`);
  }
  const repository = field('/repo_url');
  if (repository !== undefined) {
    if (typeof repository !== 'string' || siteIdentity({ repository_url: repository }, native.basePath, 'legacy identity').repositoryUrl !== native.identity.repositoryUrl) throw new Error('legacy repository URL differs from native settings');
  }
  if (analysis.navigationIntent.diagnostics.length) throw new Error('legacy navigation or redirect intent is unresolved');
  const plugins = field('/plugins');
  if (plugins !== undefined) {
    if (!Array.isArray(plugins) || plugins.length > 1) throw new Error('legacy plugins contain unsupported behavior');
    for (const plugin of plugins) {
      if (!record(plugin) || Object.keys(plugin).join(',') !== 'redirects' || !record(plugin.redirects)
          || Object.keys(plugin.redirects).join(',') !== 'redirect_maps') throw new Error('legacy plugins contain unsupported behavior');
    }
  }
  const legacyRedirects = configuredRedirects(analysis.navigationIntent.redirects?.entries.map((item) => ({ from: item.source, to: item.destination })) ?? [], 'legacy redirects');
  if (JSON.stringify(legacyRedirects) !== JSON.stringify(native.redirects)) throw new Error('legacy redirects differ from native settings');
  const nav = analysis.navigationIntent.navigation ? nativeNavigationIntent(analysis.navigationIntent.navigation.entries) : [];
  if (JSON.stringify(nav) !== JSON.stringify(native.navigation)) throw new Error('legacy navigation differs from native settings');
  return expected;
}
