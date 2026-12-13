import type { Value } from './legacy-analysis.js';
import { configuredNavigation, type ConfiguredNavigation } from './navigation.js';

interface Field { origin: string; value: Value }
export type NavigationItem =
  | { kind: 'page'; label: string | null; destination: string }
  | { kind: 'section'; label: string; children: NavigationItem[] };
export interface LegacyNavigationIntent {
  navigation: { origin: string; entries: NavigationItem[] } | null;
  redirects: { origin: string; entries: { source: string; destination: string }[] } | null;
  diagnostics: { origin: string; path: string; message: string }[];
}

/** Convert only explicitly labeled entries that fit the native navigation contract. */
export function nativeNavigationIntent(items: NavigationItem[]): ConfiguredNavigation[] {
  const convert = (entries: NavigationItem[]): ConfiguredNavigation[] => entries.map((item): ConfiguredNavigation => {
    if (item.kind === 'section') return { label: item.label, children: convert(item.children) };
    if (item.label === null) throw new Error('legacy navigation without an explicit label is unsupported');
    return { label: item.label, page: item.destination };
  });
  return configuredNavigation(convert(items), 'legacy navigation');
}

const mapping = (value: Value): value is { [key: string]: Value } =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** Preserve source intent without asserting that legacy routes or plugins are supported. */
export function extractLegacyNavigationIntent(nav: Field | undefined, plugins: Field | undefined): LegacyNavigationIntent {
  const diagnostics: LegacyNavigationIntent['diagnostics'] = [];
  const navigation: LegacyNavigationIntent['navigation'] = nav ? { origin: nav.origin, entries: [] } : null;
  const problem = (origin: string, path: string, message: string): void => { diagnostics.push({ origin, path, message }); };
  const parseEntries = (value: Value, origin: string, path: string, depth: number): NavigationItem[] => {
    if (!Array.isArray(value) || depth > 40) {
      problem(origin, path, 'navigation must contain a bounded sequence');
      return [];
    }
    return value.flatMap((entry, index): NavigationItem[] => {
      const at = `${path}/${index}`;
      if (typeof entry === 'string' && entry.trim()) return [{ kind: 'page', label: null, destination: entry }];
      if (!mapping(entry) || Object.keys(entry).length !== 1) {
        problem(origin, at, 'navigation entry must have one label and a destination or section');
        return [];
      }
      const [label, child] = Object.entries(entry)[0]!;
      if (!label.trim()) { problem(origin, at, 'navigation label must not be empty'); return []; }
      if (typeof child === 'string' && child.trim()) return [{ kind: 'page', label, destination: child }];
      if (Array.isArray(child)) return [{ kind: 'section', label, children: parseEntries(child, origin, at, depth + 1) }];
      problem(origin, at, 'navigation destination must be a string or a section');
      return [];
    });
  };
  if (nav && navigation) navigation.entries = parseEntries(nav.value, nav.origin, '/nav', 0);
  let redirects: LegacyNavigationIntent['redirects'] = null;
  if (plugins && !Array.isArray(plugins.value)) {
    problem(plugins.origin, '/plugins', 'plugin configuration is not an ordered sequence');
  }
  if (plugins && Array.isArray(plugins.value)) {
    plugins.value.forEach((plugin, index) => {
      if (plugin === 'redirects') {
        problem(plugins.origin, `/plugins/${index}/redirects`, 'redirect plugin has no explicit maps');
        return;
      }
      if (!mapping(plugin) || !('redirects' in plugin)) return;
      const at = `/plugins/${index}/redirects`;
      if (Object.keys(plugin).length !== 1) {
        problem(plugins.origin, at, 'redirect plugin declaration must have one key');
        return;
      }
      if (redirects) { problem(plugins.origin, at, 'multiple redirect declarations require manual resolution'); return; }
      redirects = { origin: plugins.origin, entries: [] };
      const config = plugin.redirects;
      if (!config || !mapping(config) || !mapping(config.redirect_maps ?? null)) {
        problem(plugins.origin, at, 'redirect maps must be a mapping');
        return;
      }
      for (const [source, destination] of Object.entries(config.redirect_maps as { [key: string]: Value })) {
        if (!source.trim() || typeof destination !== 'string' || !destination.trim()) {
          problem(plugins.origin, `${at}/redirect_maps`, 'redirect source and destination must be nonempty strings');
          continue;
        }
        redirects.entries.push({ source, destination });
      }
    });
  }
  return { navigation, redirects, diagnostics };
}
