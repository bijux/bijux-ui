/** Collect all source-owned MkDocs scopes without granting publication rights. */
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { collect as actions } from './actions.ts';
import { audit } from './locks.ts';
import { requireValue, scan, sha256 } from './grype.ts';

const root = fileURLToPath(new URL('../..', import.meta.url));
export async function collect(executable: string, image: string, source: string, output: string): Promise<any> {
  requireValue(/^[a-f0-9]{40}$/.test(source) && /^sha256:[a-f0-9]{64}$/.test(image), 'MkDocs advisory subject is invalid');
  const profileBytes = await readFile(resolve(root, 'v1/distribution/runtime-profile.json')); const profile = JSON.parse(profileBytes.toString());
  const expected = ['python-runtime', 'reader-lock', 'diagram-lock', 'python-base', 'runtime-image', 'actions'];
  requireValue(JSON.stringify(profile.required_advisory_scopes) === JSON.stringify(expected), 'MkDocs advisory coverage contract changed');
  output = resolve(output); requireValue(output.startsWith(resolve(root, 'artifacts') + '/'), 'advisory output is outside owned artifacts');
  await mkdir(output, { recursive: true });
  const scopes: Record<string, any> = {}; const errors: Record<string, string> = {};
  const capture = async (name: string, run: () => Promise<any>) => {
    try { scopes[name] = await run(); } catch (error: any) { errors[name] = error.message; }
  };
  await capture('runtime-image', () => scan(executable, 'docker:' + image, resolve(output, 'runtime-image'), source));
  await capture('python-runtime', async () => {
    const raw = execFileSync('python', ['-B', '-c', 'import json;from v1.tooling.distribution import runtime;print(json.dumps(runtime.verify("bijux-ui-mkdocs-candidate:' + source + '",runtime.expectation("' + source + '"),"' + image + '")))'], { cwd: root, timeout: 180_000, maxBuffer: 16 * 1024 * 1024 });
    const observation = JSON.parse(raw.toString());
    await writeFile(resolve(output, 'python-runtime.json'), JSON.stringify(observation, null, 2) + '\n');
    requireValue(scopes['runtime-image'], 'full image scan is unavailable for Python dependency coverage');
    return { source, image, installed_packages: observation.expectation.packages, image_scan: 'runtime-image', disposition: scopes['runtime-image'].disposition };
  });
  await capture('python-base', () => scan(executable, 'registry:' + profile.base_image, resolve(output, 'python-base'), source));
  await capture('reader-lock', () => audit(resolve(root, 'v1/tests/bijux-docs'), resolve(output, 'reader-lock'), source));
  await capture('diagram-lock', () => audit(resolve(root, 'v1/shared/bijux-docs/tooling/diagrams'), resolve(output, 'diagram-lock'), source));
  await capture('actions', () => actions('mkdocs', resolve(output, 'actions'), source));
  const retained: Record<string, any> = {};
  try {
    const catalogue = JSON.parse(execFileSync('python', ['-B', '-c', 'import json;from v1.tooling.distribution import catalogue;print(json.dumps(catalogue.all_releases()))'], { cwd: root, timeout: 240_000, maxBuffer: 1024 * 1024 }).toString());
    for (const row of catalogue) {
      try { retained[row.image] = await scan(executable, 'registry:' + row.image, resolve(output, 'retained-releases', row.image.split(':').at(-1)), row.source); }
      catch (error: any) { errors['retained:' + row.image] = error.message; }
    }
  } catch (error: any) { errors['retained-inventory'] = error.message; }
  const report = { schema: 1, line: 'mkdocs', source, image_id: image, profile_sha256: sha256(profileBytes),
    observed_at: new Date().toISOString(), scopes, retained_releases: retained, errors, required_scopes: expected,
    coverage: Object.keys(errors).length === 0 && expected.every(name => scopes[name]) ? 'complete' : 'unavailable',
    disposition: Object.keys(errors).length === 0 && expected.every(name => scopes[name]?.disposition === 'eligible')
      && Object.values(retained).every(item => item.disposition === 'eligible') ? 'eligible' : 'held',
    limit: 'current scanner/database snapshot; unresolved matches, warnings or unavailable scopes hold promotion' };
  await writeFile(resolve(output, 'receipt.json'), JSON.stringify(report, null, 2) + '\n');
  return report;
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [executable, image, source, output] = process.argv.slice(2);
  collect(executable!, image!, source!, output!).catch(error => { process.stderr.write(`${error.message}\n`); process.exitCode = 1; });
}
