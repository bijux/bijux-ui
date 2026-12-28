/** Audit complete npm locks, retaining failures and scanner errors separately. */
import { spawnSync } from 'node:child_process';
import { lstat, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { regular, requireValue, sha256 } from './grype.ts';
const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));

export function auditResult(value: any, status: number | null): any {
  requireValue((status === 0 || status === 1) && value && !value.error && value.auditReportVersion === 2
    && typeof value.vulnerabilities === 'object' && value.vulnerabilities !== null
    && typeof value.metadata?.dependencies?.total === 'number', 'npm advisory census is unavailable');
  const counts = value.metadata.vulnerabilities;
  requireValue(counts && ['info', 'low', 'moderate', 'high', 'critical', 'total'].every(key => Number.isSafeInteger(counts[key]) && counts[key] >= 0)
    && counts.total === counts.info + counts.low + counts.moderate + counts.high + counts.critical
    && (counts.total === 0 ? status === 0 : status === 1), 'npm advisory totals or exit status disagree');
  return { severity: counts, dependencies: value.metadata.dependencies, disposition: counts.total === 0 ? 'eligible' : 'held' };
}

export async function audit(directory: string, output: string, source: string): Promise<any> {
  requireValue(/^[a-f0-9]{40}$/.test(source), 'lock source is invalid');
  directory = resolve(directory); output = resolve(output);
  requireValue(directory.startsWith(root + '/') && output.startsWith(resolve(root, 'artifacts') + '/'), 'lock audit requires owned source and artifact paths');
  for (let current = directory;; current = dirname(current)) {
    for (const name of ['.npmrc', ...(current === directory ? ['npm-shrinkwrap.json'] : [])]) {
      try { await lstat(resolve(current, name)); throw new Error('npm project configuration or alternate lock is unsupported for complete coverage'); }
      catch (error: any) { if (error.code !== 'ENOENT') throw error; }
    }
    if (current === root) break;
  }
  const lock = resolve(directory, 'package-lock.json'); await regular(lock);
  const before = sha256(await readFile(lock));
  const value = JSON.parse(await readFile(lock, 'utf8'));
  requireValue(value.lockfileVersion === 3 && value.packages && value.packages[''] && Object.keys(value.packages).length > 1, 'complete npm v3 inventory is unavailable');
  const workspaces = value.packages[''].workspaces;
  requireValue(workspaces === undefined || Array.isArray(workspaces) && workspaces.length > 0
    && workspaces.every((path: unknown) => typeof path === 'string' && path.length > 0), 'workspace lock inventory is unsupported');
  await mkdir(output, { recursive: true });
  const user = resolve(output, 'user.npmrc'); const global = resolve(output, 'global.npmrc');
  await writeFile(user, '', { flag: 'wx' }); await writeFile(global, '', { flag: 'wx' });
  const arguments_ = ['audit', '--package-lock-only', '--json', '--ignore-scripts', '--include=prod', '--include=dev',
    '--include=optional', '--include=peer', '--registry=https://registry.npmjs.org', '--strict-ssl=true', '--audit-level=info',
    '--userconfig=' + user, '--globalconfig=' + global, '--workspaces=' + Boolean(workspaces), ...(workspaces ? ['--include-workspace-root'] : [])];
  const environment = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^npm_config_/i.test(key) && !['NODE_ENV', 'NODE_OPTIONS'].includes(key)));
  const result = spawnSync('npm', arguments_, { cwd: directory, env: environment, timeout: 180_000, maxBuffer: 16 * 1024 * 1024 });
  await writeFile(resolve(output, 'report.json'), result.stdout ?? ''); await writeFile(resolve(output, 'stderr.log'), result.stderr ?? '');
  await writeFile(resolve(output, 'invocation.json'), JSON.stringify({ source, lock_sha256: before, arguments: arguments_, status: result.status, signal: result.signal, observed_at: new Date().toISOString(), scope: 'all production, development, optional, peer and workspace lock dependencies; empty user/global config; ambient npm/node filters removed' }, null, 2) + '\n');
  requireValue(!result.error && before === sha256(await readFile(lock)), 'npm audit is unavailable or changed the source lock');
  const summary = { schema: 1, source, lock_sha256: before, ...auditResult(JSON.parse(result.stdout.toString()), result.status) };
  await writeFile(resolve(output, 'summary.json'), JSON.stringify(summary, null, 2) + '\n');
  return summary;
}
