import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { lstat, readFile } from 'node:fs/promises';
import { basename, extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const typescriptExtensions = new Set(['.ts', '.tsx', '.mts', '.cts']);
const passiveExtensions = new Set(['.md', '.json', '.yaml', '.yml', '.toml', '.lock', '.css', '.svg', '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.woff', '.woff2', '.txt']);
const passiveNames = new Set(['LICENSE', 'Dockerfile', '.gitignore', '.dockerignore']);
const importedRoot = 'v2/tests/fixtures/imported/';
const manifestPath = importedRoot + 'manifest.json';
const inert = (path: string): boolean => path.startsWith('v2/examples/') || path.startsWith(importedRoot);

/** Classify owned implementation positively; examples and imported fixtures are inert data. */
export function sourceViolation(path: string, content: Uint8Array, mode = '100644'): string | undefined {
  if (path.startsWith('v1/')) return undefined;
  if (!['100644', '100755'].includes(mode)) return `${path}: source policy requires regular tracked files`;
  const extension = extname(path).toLowerCase();
  const shebang = content[0] === 0x23 && content[1] === 0x21;
  if (path.startsWith(importedRoot) && typescriptExtensions.has(extension)) return `${path}: store imported TypeScript bytes as inert text outside compiler and test discovery`;
  if (inert(path)) return mode === '100755' || shebang ? `${path}: inert example or fixture cannot be executable` : undefined;
  if (typescriptExtensions.has(extension)) return undefined;
  if (mode === '100755' || shebang) return `${path}: executable source outside TypeScript ownership`;
  if (passiveExtensions.has(extension) || passiveNames.has(basename(path))) return undefined;
  return `${path}: unclassified first-party implementation; TypeScript source is required`;
}

/** Imported data binds exact original bytes to an immutable public source and license. */
export function fixtureViolations(files: Map<string, Uint8Array>): string[] {
  const imported = [...files.keys()].filter(path => path.startsWith(importedRoot) && path !== manifestPath).sort();
  if (!imported.length && !files.has(manifestPath)) return [];
  try {
    const manifest = JSON.parse(new TextDecoder().decode(files.get(manifestPath)));
    if (!manifest || manifest.schema !== 1 || Object.keys(manifest).sort().join(',') !== 'files,schema' || !Array.isArray(manifest.files)) throw new Error('invalid fixture manifest');
    const paths: string[] = [];
    for (const entry of manifest.files) {
      if (!entry || Object.keys(entry).sort().join(',') !== 'license,path,sha256,source'
        || typeof entry.path !== 'string' || !entry.path.startsWith(importedRoot) || entry.path === manifestPath
        || entry.path.split('/').some((part: string) => !part || part === '.' || part === '..')
        || !/^[a-f0-9]{64}$/.test(entry.sha256) || typeof entry.license !== 'string' || !/^[A-Za-z0-9.+-]+$/.test(entry.license)
        || typeof entry.source !== 'string' || !/^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/blob\/[a-f0-9]{40}\/[^?#]+$/.test(entry.source)) throw new Error('invalid imported fixture identity');
      const content = files.get(entry.path);
      if (!content || createHash('sha256').update(content).digest('hex') !== entry.sha256) throw new Error('imported fixture bytes differ');
      paths.push(entry.path);
    }
    if (new Set(paths).size !== paths.length || JSON.stringify(paths.sort()) !== JSON.stringify(imported)) throw new Error('imported fixture inventory differs');
    return [];
  } catch (error) { return [`${manifestPath}: ${error instanceof Error ? error.message : String(error)}`]; }
}

async function main(): Promise<void> {
  const repository = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
  const records = execFileSync('git', ['ls-files', '--stage', '-z'], { cwd: repository, encoding: 'utf8' }).split('\0').filter(Boolean);
  const failures: string[] = []; const files = new Map<string, Uint8Array>();
  for (const record of records) {
    const match = /^(100644|100755|120000|160000) [a-f0-9]+ 0\t(.+)$/.exec(record);
    if (!match) { failures.push('unmerged or invalid source inventory'); continue; }
    const [, mode, path] = match;
    if (path!.startsWith('v1/')) continue;
    const location = resolve(repository, path!); const stat = await lstat(location);
    if (!stat.isFile() || !['100644', '100755'].includes(mode!)) { failures.push(`${path}: source policy requires regular tracked files`); continue; }
    const content = await readFile(location); files.set(path!, content);
    const failure = sourceViolation(path!, content, (stat.mode & 0o111) !== 0 || mode === '100755' ? '100755' : mode);
    if (failure) failures.push(failure);
  }
  failures.push(...fixtureViolations(files));
  if (failures.length) throw new Error(failures.join('\n'));
}

const entry = process.argv[1];
const isMain = typeof import.meta.main === 'boolean' ? import.meta.main
  : Boolean(entry && realpathSync(fileURLToPath(import.meta.url)) === realpathSync(entry));
if (isMain) {
  main().catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
