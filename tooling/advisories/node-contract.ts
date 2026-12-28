/** Promotion requires a complete current snapshot for the exact tested image. */
export const requiredScopes = ['workspace-lock', 'packed-consumers', 'browser-bundles', 'build-image', 'runtime-image', 'actions'];
const requireValue = (condition: unknown, message: string): void => { if (!condition) throw new Error(message); };

export function eligible(value: any, source: string, image: string, now = Date.now(), retainedImages: string[] = []): void {
  const age = now - Date.parse(value?.observed_at);
  requireValue(value?.schema === 1 && value.line === 'node' && /^[a-f0-9]{40}$/.test(source)
    && /^sha256:[a-f0-9]{64}$/.test(image) && /^sha256:[a-f0-9]{64}$/.test(value.build_image_id) && value.build_image_id !== image && value.source === source && value.image_id === image, 'Node advisory subject differs');
  requireValue(Number.isFinite(age) && age >= 0 && age <= 86_400_000, 'Node advisory snapshot is stale or future-dated');
  const fresh = (date: string): boolean => { const elapsed = now - Date.parse(date); return Number.isFinite(elapsed) && elapsed >= 0 && elapsed <= 86_400_000; };
  requireValue(JSON.stringify(value.required_scopes) === JSON.stringify(requiredScopes)
    && value.coverage === 'complete' && value.disposition === 'eligible' && value.errors && Object.keys(value.errors).length === 0
    && value.scopes && JSON.stringify(Object.keys(value.scopes).sort()) === JSON.stringify([...requiredScopes].sort())
    && requiredScopes.every(name => value.scopes[name]?.disposition === 'eligible' && value.scopes[name]?.source === source && fresh(value.scopes[name]?.observed_at))
    && ['build-image', 'runtime-image'].every(name => fresh(value.scopes[name]?.scanned_at) && fresh(value.scopes[name]?.database?.built))
    && retainedImages.length > 0 && value.retained_releases
    && JSON.stringify(Object.keys(value.retained_releases).sort()) === JSON.stringify([...retainedImages].sort()) && Object.values(value.retained_releases).every((item: any) => item?.disposition === 'eligible' && fresh(item?.scanned_at) && fresh(item?.database?.built)), 'Node advisory coverage is unavailable or held');
}

/** Correlate actual esbuild input inventory with the scanned complete build lock. */
export function browserInventory(value: any): any {
  requireValue(value?.lock?.lockfileVersion === 3 && value.lock.packages && value.bundles
    && JSON.stringify(Object.keys(value.bundles).sort()) === JSON.stringify(['codeCopy', 'diagram', 'redirect', 'search']), 'browser dependency inventory is unavailable');
  const represented = new Set<string>(); const outputs: Record<string, string> = {};
  for (const [kind, bundle] of Object.entries(value.bundles) as [string, any][]) {
    requireValue(bundle?.schema === 1 && typeof bundle.file === 'string' && /^[a-z0-9-]+\.js$/.test(bundle.file)
      && /^[a-f0-9]{64}$/.test(bundle.output_sha256) && value.runtime?.[bundle.file] === bundle.output_sha256
      && bundle.metafile?.inputs && Object.keys(bundle.metafile.inputs).length > 0, 'browser output differs from build inventory');
    requireValue(bundle.format === (kind === 'redirect' ? 'iife' : 'esm'), 'browser execution format differs');
    for (const path of Object.keys(bundle.metafile.inputs)) {
      requireValue(!path.includes('node_modules/astro/') && !path.includes('node_modules/@astrojs/starlight/'), 'excluded engine appears in browser bundle');
      if (path.startsWith('node_modules/')) {
        const packages = Object.keys(value.lock.packages).filter(name => name && path.startsWith(name + '/')).sort((a, b) => b.length - a.length);
        requireValue(packages.length > 0 && typeof value.lock.packages[packages[0]!]?.version === 'string', 'browser dependency has no resolved lock identity');
        represented.add(packages[0]!);
      } else requireValue(path.startsWith('packages/core/src/'), 'browser input is outside the reviewed source and dependency inventory');
    }
    outputs[bundle.file] = bundle.output_sha256;
  }
  requireValue(new Set(Object.keys(outputs)).size === 4 && represented.size > 0, 'browser dependency population is empty');
  return { outputs, dependencies: [...represented].sort().map(path => ({ path, version: value.lock.packages[path].version })),
    coverage: 'actual esbuild inputs correlated to the full workspace lock audit; build and runtime image scans remain separate', disposition: 'eligible' };
}
