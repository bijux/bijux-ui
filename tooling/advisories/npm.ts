/** Complete npm dependency scope and report admission shared by consumers and audits. */
function requireReport(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

export function auditResult(value: any, status: number | null): any {
  requireReport((status === 0 || status === 1) && value && !value.error && value.auditReportVersion === 2
    && typeof value.vulnerabilities === 'object' && value.vulnerabilities !== null
    && typeof value.metadata?.dependencies?.total === 'number', 'npm advisory census is unavailable');
  const counts = value.metadata.vulnerabilities;
  requireReport(counts && ['info', 'low', 'moderate', 'high', 'critical', 'total'].every(key => Number.isSafeInteger(counts[key]) && counts[key] >= 0)
    && counts.total === counts.info + counts.low + counts.moderate + counts.high + counts.critical
    && (counts.total === 0 ? status === 0 : status === 1), 'npm advisory totals or exit status disagree');
  return { severity: counts, dependencies: value.metadata.dependencies, disposition: counts.total === 0 ? 'eligible' : 'held' };
}

export function dependencyOptions(user: string, global: string, cache: string, workspaces = false): string[] {
  return ['--ignore-scripts', '--include=prod', '--include=dev', '--include=optional', '--include=peer',
    '--registry=https://registry.npmjs.org', '--strict-ssl=true', '--audit-level=info', '--userconfig=' + user,
    '--globalconfig=' + global, '--cache=' + cache, '--workspaces=' + workspaces, ...(workspaces ? ['--include-workspace-root'] : [])];
}

export function npmEnvironment(environment: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(environment).filter(([key]) => !/^npm_config_/i.test(key)
    && !['NODE_ENV', 'NODE_OPTIONS', 'NODE_PATH'].includes(key) && !/(?:_TOKEN|_SECRET|_PASSWORD|_KEY)$/i.test(key)));
}
