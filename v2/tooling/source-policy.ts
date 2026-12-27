import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const forbiddenExtensions = new Set([
  '.js', '.jsx', '.mjs', '.cjs', '.py', '.sh', '.bash', '.zsh', '.rb', '.pl', '.lua', '.go', '.rs', '.vue', '.astro',
]);
const typescriptExtensions = new Set(['.ts', '.tsx', '.mts', '.cts']);

/** Identify executable source that falls outside the first-party TypeScript policy. */
export function sourceViolation(path: string, content: Uint8Array): string | undefined {
  if (path.startsWith('v1/')) return undefined;
  const extension = extname(path).toLowerCase();
  if (forbiddenExtensions.has(extension)) return `${path}: forbidden first-party source extension ${extension}`;
  if (content[0] === 0x23 && content[1] === 0x21 && !typescriptExtensions.has(extension)) {
    return `${path}: executable shebang outside TypeScript source`;
  }
  return undefined;
}

async function main(): Promise<void> {
  const repository = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
  const paths = execFileSync('git', ['ls-files', '-z'], { cwd: repository, encoding: 'utf8' }).split('\0').filter(Boolean);
  const failures: string[] = [];
  for (const path of paths) {
    const failure = sourceViolation(path, await readFile(resolve(repository, path)));
    if (failure) failures.push(failure);
  }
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
