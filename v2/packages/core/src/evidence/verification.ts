import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { extname, isAbsolute, relative, resolve, sep } from 'node:path';

export interface EvidenceArtifact {
  path: string;
  sha256: string;
  bytes: number;
}

/** Verify a locally admitted passive data file without displaying or executing it. */
export async function verifyEvidenceArtifact(root: string, path: string, expectedSha256: string, admitted: string[]): Promise<EvidenceArtifact> {
  const parts = path.split('/');
  if (!path || isAbsolute(path) || parts.some((part) => !part || part.startsWith('.') || !/^[A-Za-z0-9._-]+$/.test(part))) throw new Error('invalid evidence path');
  if (!admitted.includes(path)) throw new Error('evidence artifact is not admitted');
  if (!['.csv', '.json'].includes(extname(path).toLowerCase())) throw new Error('unsupported evidence artifact type');
  if (!/^[a-f0-9]{64}$/.test(expectedSha256)) throw new Error('invalid evidence identity');
  const suppliedRoot = resolve(root);
  const rootInfo = await lstat(suppliedRoot);
  if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink()) throw new Error('evidence root must be a real directory');
  const base = await realpath(suppliedRoot);
  let file = base;
  try {
    for (const part of parts) {
      file = resolve(file, part);
      const location = relative(base, file);
      if (!location || isAbsolute(location) || location === '..' || location.startsWith(`..${sep}`)) throw new Error('invalid evidence path');
      if ((await lstat(file)).isSymbolicLink()) throw new Error('evidence symlink is not admitted');
    }
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new Error('evidence artifact is unavailable');
    throw error;
  }
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size > 10_485_760) throw new Error('evidence artifact exceeds type or size limits');
    const content = await handle.readFile();
    if (content.length !== info.size) throw new Error('evidence artifact changed while reading');
    const sha256 = createHash('sha256').update(content).digest('hex');
    if (sha256 !== expectedSha256) throw new Error('evidence artifact identity differs');
    return { path, sha256, bytes: content.length };
  } finally { await handle.close(); }
}
