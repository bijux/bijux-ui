/** Audit complete npm locks, retaining failures and scanner errors separately. */
import { spawnSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { requireValue, sha256 } from './grype.ts';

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
  const lock = resolve(directory, 'package-lock.json'); const before = sha256(await readFile(lock));
  const value = JSON.parse(await readFile(lock, 'utf8'));
  requireValue(value.lockfileVersion === 3 && value.packages && Object.keys(value.packages).length > 1, 'complete npm v3 inventory is unavailable');
  await mkdir(output, { recursive: true });
  const result = spawnSync('npm', ['audit', '--package-lock-only', '--json', '--ignore-scripts'], { cwd: directory, timeout: 180_000, maxBuffer: 16 * 1024 * 1024 });
  await writeFile(resolve(output, 'report.json'), result.stdout ?? ''); await writeFile(resolve(output, 'stderr.log'), result.stderr ?? '');
  await writeFile(resolve(output, 'invocation.json'), JSON.stringify({ source, lock_sha256: before, status: result.status, signal: result.signal, observed_at: new Date().toISOString(), scope: 'all declared production and development lock dependencies' }, null, 2) + '\n');
  requireValue(!result.error && before === sha256(await readFile(lock)), 'npm audit is unavailable or changed the source lock');
  const summary = { schema: 1, source, lock_sha256: before, ...auditResult(JSON.parse(result.stdout.toString()), result.status) };
  await writeFile(resolve(output, 'summary.json'), JSON.stringify(summary, null, 2) + '\n');
  return summary;
}
