/** Admit one reviewed scanner before execution and retain unsuppressed reports. */
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmod, copyFile, lstat, mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

const root = fileURLToPath(new URL('../..', import.meta.url));
export const sha256 = (value: Uint8Array | string): string => createHash('sha256').update(value).digest('hex');
export function requireValue(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
export const profile = JSON.parse(await readFile(new URL('./scanner.json', import.meta.url), 'utf8'));

export function release(value: any): void {
  requireValue(value?.id === profile.release_id && value.immutable === true && value.draft === false
    && value.prerelease === false && value.tag_name === `v${profile.version}` && Array.isArray(value.assets), 'scanner release is not the reviewed immutable release');
  const expected = [[`grype_${profile.version}_checksums.txt`, profile.checksums_sha256, 1468],
    ...Object.values(profile.platforms).map((item: any) => [item.archive, item.archive_sha256, item.archive_bytes])];
  for (const [name, digest, size] of expected) {
    const matches = value.assets.filter((item: any) => item?.name === name);
    requireValue(matches.length === 1 && matches[0].digest === `sha256:${digest}` && matches[0].size === size, 'scanner archive identity changed');
  }
}

export function github(path: string): any {
  requireValue(/^repos\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\//.test(path) || path.startsWith('advisories?'), 'advisory API route is invalid');
  const value = execFileSync('gh', ['api', '--hostname', 'github.com', path], { timeout: 30_000, maxBuffer: 8 * 1024 * 1024, env: { ...process.env, GH_HOST: 'github.com' } });
  return JSON.parse(value.toString());
}

export async function preflight(observe = github): Promise<void> {
  release(observe(`repos/anchore/grype/releases/${profile.release_id}`));
  const tag = observe(`repos/anchore/grype/git/ref/tags/v${profile.version}`);
  requireValue(tag?.object?.type === 'tag' && tag.object.sha === profile.tag_object, 'scanner tag identity changed');
  const object = observe(`repos/anchore/grype/git/tags/${profile.tag_object}`);
  requireValue(object?.object?.type === 'commit' && object.object.sha === profile.source_commit, 'scanner source commit changed');
  const installer = observe(`repos/anchore/grype/contents/install.sh?ref=${profile.source_commit}`);
  requireValue(installer?.encoding === 'base64' && typeof installer.content === 'string'
    && sha256(Buffer.from(installer.content, 'base64')) === profile.installer_sha256, 'scanner installer changed');
}

export async function regular(path: string): Promise<void> {
  let current = resolve(path);
  for (;;) {
    requireValue(!(await lstat(current)).isSymbolicLink(), 'advisory path contains an alias');
    if (dirname(current) === current) break;
    current = dirname(current);
  }
  requireValue((await lstat(path)).isFile(), 'advisory input is not a regular file');
}

async function ownedOutput(path: string): Promise<string> {
  const destination = resolve(path);
  requireValue(destination.startsWith(resolve(root, 'artifacts') + '/'), 'advisory output is outside owned artifacts');
  let current = destination;
  for (;;) {
    try { requireValue(!(await lstat(current)).isSymbolicLink(), 'advisory output contains an alias'); }
    catch (error: any) { if (error.code !== 'ENOENT') throw error; }
    if (dirname(current) === current) break;
    current = dirname(current);
  }
  return destination;
}

/** Hash the action's cached result before its first execution, then own a copy. */
export async function qualify(input: string, destination: string): Promise<string> {
  destination = await ownedOutput(destination);
  const platform = `${process.platform === 'win32' ? 'windows' : process.platform}_${process.arch === 'x64' ? 'amd64' : process.arch}`;
  const expected = profile.platforms[platform];
  requireValue(expected && destination.startsWith(resolve(root, 'artifacts') + '/'), 'scanner platform or output is unsupported');
  await regular(input);
  const bytes = await readFile(input);
  requireValue(bytes.length === expected.executable_bytes && sha256(bytes) === expected.executable_sha256, 'scanner executable changed before execution');
  await mkdir(destination, { recursive: false, mode: 0o700 });
  requireValue(await realpath(destination) === destination, 'scanner destination contains an alias');
  const output = resolve(destination, 'grype');
  await copyFile(input, output, 1); await chmod(output, 0o700);
  requireValue(sha256(await readFile(output)) === expected.executable_sha256, 'scanner copy changed');
  const identity = JSON.parse(execFileSync(output, ['version', '-o', 'json'], { timeout: 30_000, maxBuffer: 1024 * 1024 }).toString());
  requireValue(identity.application === 'grype' && identity.version === profile.version && identity.gitCommit === profile.source_commit
    && identity.platform === platform.replace('_', '/'), 'scanner native executable identity changed');
  await writeFile(resolve(destination, 'identity.json'), JSON.stringify({ ...identity, executable_sha256: expected.executable_sha256 }, null, 2) + '\n');
  return output;
}

/** Presence and freshness are separate from vulnerability disposition. */
export function report(value: any, source: string, warnings: string, now = Date.now()): any {
  requireValue(/^[a-f0-9]{40}$/.test(source) && value?.descriptor?.name === 'grype' && value.descriptor.version === profile.version
    && Array.isArray(value.matches) && (value.ignoredMatches === undefined || Array.isArray(value.ignoredMatches)), 'advisory report is incomplete');
  const database = value.descriptor.db?.status;
  const elapsed = now - Date.parse(database?.built);
  requireValue(database?.valid === true && Number.isFinite(elapsed) && elapsed >= 0 && elapsed <= 86400_000
    && typeof database.from === 'string' && decodeURIComponent(database.from).includes('checksum=sha256:'), 'advisory database is missing, unverified or stale');
  const configuration = value.descriptor.configuration;
  requireValue(configuration && configuration['only-fixed'] === false && configuration['only-notfixed'] === false
    && Array.isArray(configuration['vex-documents']) && configuration['vex-documents'].length === 0
    && Array.isArray(configuration.ignore) && (configuration.ignore.length === 0 || isDeepStrictEqual(configuration.ignore, profile.builtin_ignores)),
  'advisory matching configuration is unavailable or filtered');
  const counts: Record<string, number> = {};
  for (const item of value.matches) {
    requireValue(typeof item?.vulnerability?.id === 'string' && typeof item?.artifact?.name === 'string'
      && typeof item.artifact.version === 'string' && ['Critical', 'High', 'Medium', 'Low', 'Negligible', 'Unknown'].includes(item.vulnerability.severity), 'advisory match is incomplete');
    counts[item.vulnerability.severity] = (counts[item.vulnerability.severity] ?? 0) + 1;
  }
  const held = Boolean((counts.Critical ?? 0) + (counts.High ?? 0) + (counts.Unknown ?? 0)) || warnings.trim() !== '' || (value.ignoredMatches?.length ?? 0) > 0;
  return { schema: 1, source, scanner: profile.version, scanned_at: new Date(now).toISOString(), database,
    matches: value.matches.length, severity: counts, ignored_matches: value.ignoredMatches?.length ?? 0,
    ignore_configuration: configuration.ignore, warnings_present: warnings.trim() !== '',
    disposition: held ? 'held' : 'eligible', limit: 'snapshot only; no automatic waiver or continuing absence claim' };
}

export async function scan(executable: string, input: string, output: string, source: string): Promise<any> {
  output = await ownedOutput(output);
  await regular(executable);
  const digest = sha256(await readFile(executable));
  requireValue(Object.values(profile.platforms).some((item: any) => item.executable_sha256 === digest), 'scanner executable changed');
  requireValue(input.startsWith('docker:sha256:') && /^docker:sha256:[a-f0-9]{64}$/.test(input)
    || /^registry:(?:ghcr\.io\/bijux\/bijux-ui@sha256:[a-f0-9]{64}|python:3\.11-slim@sha256:[a-f0-9]{64})$/.test(input)
    || input.startsWith('sbom:') && input.slice(5).startsWith(resolve(root, 'artifacts') + '/'), 'scan subject is not an immutable owned input');
  await mkdir(output, { recursive: true });
  const configuration = resolve(output, 'grype.yaml');
  await writeFile(configuration, 'ignore: []\nvex-documents: []\nonly-fixed: false\nonly-notfixed: false\ndb:\n  cache-dir: ' + JSON.stringify(resolve(root, 'artifacts/advisories/database')) + '\n  validate-by-hash-on-start: true\n  validate-age: true\n  max-allowed-built-age: 24h\n  require-update-check: true\n');
  const environment = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GRYPE_') && !['DOCKER_AUTH_CONFIG', 'REGISTRY_AUTH_FILE', 'GH_TOKEN', 'GITHUB_TOKEN'].includes(key)));
  const result = spawnSync(executable, ['-c', configuration, input, '-o', 'json'], { env: environment, timeout: 180_000, maxBuffer: 64 * 1024 * 1024 });
  await writeFile(resolve(output, 'report.json'), result.stdout ?? ''); await writeFile(resolve(output, 'stderr.log'), result.stderr ?? '');
  await writeFile(resolve(output, 'invocation.json'), JSON.stringify({ source, input, executable_sha256: digest, status: result.status, signal: result.signal, observed_at: new Date().toISOString() }, null, 2) + '\n');
  requireValue(result.status === 0 && !result.error, 'advisory scanner is unavailable');
  const summary = report(JSON.parse(result.stdout.toString()), source, result.stderr.toString());
  await writeFile(resolve(output, 'summary.json'), JSON.stringify(summary, null, 2) + '\n');
  return summary;
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  if (command === 'preflight' && args.length === 0) await preflight();
  else if (command === 'qualify' && args.length === 2) process.stdout.write(await qualify(args[0]!, resolve(args[1]!)) + '\n');
  else if (command === 'scan' && args.length === 4) await scan(args[0]!, args[1]!, args[2]!, args[3]!);
  else throw new Error('usage: grype.ts preflight|qualify input owned-output|scan executable immutable-input output source');
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main().catch(error => { process.stderr.write(`${error.message}\n`); process.exitCode = 1; });
