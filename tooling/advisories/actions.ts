/** Finite workflow-shape admission keeps pinned action coverage complete. */
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { github, requireValue, sha256 } from './grype.ts';

const root = fileURLToPath(new URL('../..', import.meta.url));
const catalogue = JSON.parse(await readFile(new URL('./actions.json', import.meta.url), 'utf8'));

export function uses(text: string): string[] {
  const result = new Set<string>(); let block: number | undefined;
  for (const original of text.split('\n')) {
    requireValue(!original.includes('\t'), 'workflow tabs are not admitted');
    if (!original.trim() || original.trimStart().startsWith('#')) continue;
    const indent = original.length - original.trimStart().length;
    if (block !== undefined && indent > block) continue;
    block = undefined;
    const line = original.trimStart().replace(/^- /, '');
    const scalar = line.match(/^([A-Za-z0-9_-]+):\s*([|>])[+-]?\s*(?:#.*)?$/);
    if (scalar) { requireValue(scalar[1] !== 'uses', 'action cannot be declared as an opaque block'); block = indent; continue; }
    if (/^(?:run|script|body):\s+/.test(line)) continue;
    const content = line.replace(/\$\{\{.*?\}\}/g, '').replace(/\s+#.*$/, '');
    requireValue(!/^[?"'&*!]|^<<:|:\s*[&*!]|[{}]/.test(content.replace(/\{\}/g, '')), 'workflow contains an unadmitted mapping, alias or tag');
    const key = content.match(/^([A-Za-z0-9_-]+):(?:\s|$)/)?.[1];
    if (key !== 'uses') continue;
    const action = line.match(/^uses:\s*['"]?([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*)@([a-f0-9]{40})['"]?\s*(?:#.*)?$/);
    requireValue(action, 'action is not pinned to one complete source identity');
    result.add(`${action[1]}@${action[2]}`);
  }
  requireValue(result.size > 0, 'workflow has no admitted action inventory');
  return [...result].sort();
}

export function selected(paths: string[], line: string): string[] {
  requireValue(line === 'mkdocs' || line === 'node', 'advisory line is invalid');
  const known: Record<string, string[]> = {
    'candidate.yml': ['node'], 'verify.yml': ['node'], 'reconcile-verdict.yml': ['node', 'mkdocs'], 'mkdocs-unit.yml': ['mkdocs'],
    'mkdocs-browser.yml': ['mkdocs'],
    'deploy-documentation.yml': ['mkdocs'],
    'mkdocs-candidate.yml': ['mkdocs'], 'mkdocs-advisories.yml': ['mkdocs'],
    'node-advisories.yml': ['node'], 'legacy-diagnostic.yml': ['node', 'mkdocs'],
  };
  for (const path of paths) requireValue(known[path], `workflow advisory ownership is unavailable: ${path}`);
  return paths.filter(path => known[path]!.includes(line)).sort();
}

export function versions(identity: string): any {
  requireValue(catalogue.schema === 1 && Array.isArray(catalogue.actions), 'reviewed action catalogue is unavailable');
  const rows = catalogue.actions.filter((row: any) => row?.uses === identity);
  requireValue(rows.length === 1, 'pinned action has no reviewed advisory version mapping');
  const row = rows[0]; const [path] = identity.split('@');
  requireValue(row.repository === path.split('/').slice(0, 2).join('/') && Array.isArray(row.versions) && row.versions.length > 0
    && new Set(row.versions).size === row.versions.length && row.versions.every((tag: any) => typeof tag === 'string' && /^v?\d+\.\d+\.\d+$/.test(tag)), 'action advisory versions are incomplete');
  return row;
}

export function inspect(identity: string, observe = github): any {
  const row = versions(identity); const commit = identity.split('@')[1]; const results = [];
  for (const version of row.versions) {
    const reference = observe(`repos/${row.repository}/git/ref/tags/${version}`);
    let object = reference?.object;
    if (object?.type === 'tag') object = observe(`repos/${row.repository}/git/tags/${object.sha}`)?.object;
    requireValue(object?.type === 'commit' && object.sha === commit, 'action version no longer names the reviewed executable source');
    const records = [];
    for (let page = 1; page <= 10; page++) {
      const entries = observe(`advisories?ecosystem=actions&affects=${encodeURIComponent(row.repository + '@' + version.replace(/^v/, ''))}&per_page=100&page=${page}`);
      requireValue(Array.isArray(entries) && entries.length <= 100, 'Actions advisory census is unavailable');
      for (const entry of entries) {
        requireValue(typeof entry?.ghsa_id === 'string' && typeof entry.severity === 'string' && Array.isArray(entry.vulnerabilities)
          && entry.vulnerabilities.some((item: any) => item?.package?.ecosystem === 'actions' && item.package.name === row.repository), 'Actions advisory is malformed or has different package ownership');
        records.push(entry);
      }
      if (entries.length < 100) break;
      requireValue(page < 10, 'Actions advisory census is incomplete');
    }
    results.push({ version, records });
  }
  return { uses: identity, repository: row.repository, results,
    disposition: results.some(result => result.records.some((entry: any) => entry.withdrawn_at == null)) ? 'held' : 'eligible' };
}

export async function collect(line: string, output: string, source: string): Promise<any> {
  requireValue(/^[a-f0-9]{40}$/.test(source), 'Actions source identity is invalid');
  const all = (await readdir(resolve(root, '.github/workflows'))).filter(path => /\.ya?ml$/.test(path));
  const workflows: Record<string, any> = {}; const actions = new Set<string>();
  for (const name of selected(all, line)) {
    const raw = await readFile(resolve(root, '.github/workflows', name)); const entries = uses(raw.toString());
    workflows[name] = { sha256: sha256(raw), uses: entries }; entries.forEach(entry => actions.add(entry));
  }
  const results = [...actions].sort().map(identity => inspect(identity));
  const report = { schema: 1, line, source, observed_at: new Date().toISOString(), workflows, actions: results,
    disposition: results.some(item => item.disposition === 'held') ? 'held' : 'eligible',
    limit: 'reviewed pinned action versions against current public GitHub advisory database; not an absence guarantee' };
  requireValue(resolve(output).startsWith(resolve(root, 'artifacts') + '/'), 'Actions output is outside owned artifacts');
  await mkdir(output, { recursive: true }); await writeFile(resolve(output, 'actions.json'), JSON.stringify(report, null, 2) + '\n');
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [line, output, source] = process.argv.slice(2);
  collect(line!, output!, source!).catch(error => { process.stderr.write(`${error.message}\n`); process.exitCode = 1; });
}
