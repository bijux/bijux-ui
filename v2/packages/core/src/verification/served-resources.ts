import { createHash } from 'node:crypto';
import { constants, type BigIntStats } from 'node:fs';
import { lstat, open, realpath, type FileHandle } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';

const blockBytes = 65_536;
const maximumBytes = 52_428_800;
const digest = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');
const identity = (value: BigIntStats): string => [value.dev, value.ino, value.mode, value.nlink,
  value.size, value.mtimeNs, value.ctimeNs].map(String).join(':');

export interface VerifiedResource {
  readonly size: number;
  inspect(): Promise<void>;
  read(start: number, end: number): Promise<Buffer>;
}

async function ordinary(file: string, handle: FileHandle, expected: string): Promise<void> {
  const [descriptor, path] = await Promise.all([handle.stat({ bigint: true }), lstat(file, { bigint: true })]);
  if (!descriptor.isFile() || descriptor.nlink !== 1n || !path.isFile()
      || identity(descriptor) !== expected || identity(path) !== expected || await realpath(file) !== file) {
    throw new Error('verified resource changed after capture');
  }
}

async function readBytes(handle: FileHandle, offset: number, size: number): Promise<Buffer> {
  const bytes = Buffer.alloc(size);
  let length = 0;
  while (length < size) {
    const result = await handle.read(bytes, length, size - length, offset + length);
    if (!result.bytesRead) break;
    length += result.bytesRead;
  }
  return bytes.subarray(0, length);
}

function resource(file: string, size: number, initialIdentity: string, expectedDigest: string, blocks: string[]): VerifiedResource {
  let expected = initialIdentity;
  async function captured<T>(operation: (handle: FileHandle) => Promise<T>): Promise<T> {
    const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const current = await handle.stat({ bigint: true });
      if (!current.isFile() || current.nlink !== 1n || current.size !== BigInt(size)) throw new Error('verified resource is no longer ordinary output');
      const observed = identity(current);
      if (observed !== expected) {
        await ordinary(file, handle, observed);
        const bytes = await readBytes(handle, 0, size + 1);
        if (bytes.length !== size || digest(bytes) !== expectedDigest) throw new Error('changed resource differs from verified output');
        await ordinary(file, handle, observed);
        expected = observed;
      } else await ordinary(file, handle, observed);
      const result = await operation(handle);
      await ordinary(file, handle, observed);
      return result;
    } finally { await handle.close(); }
  }
  return Object.freeze({ size,
    inspect: (): Promise<void> => captured(async () => {}),
    read: (start: number, end: number): Promise<Buffer> => captured(async (handle) => {
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0
          || (size === 0 ? start !== 0 || end !== -1 : end < start || end >= size)) throw new Error('invalid verified resource range');
      const output = Buffer.alloc(end - start + 1);
      for (let offset = Math.floor(start / blockBytes) * blockBytes; offset <= end; offset += blockBytes) {
        const bytes = await readBytes(handle, offset, Math.min(blockBytes, size - offset));
        if (digest(bytes) !== blocks[offset / blockBytes]) throw new Error('verified resource block differs');
        const first = Math.max(start, offset);
        const last = Math.min(end + 1, offset + bytes.length);
        bytes.copy(output, first - start, first - offset, last - offset);
      }
      return output;
    }),
  });
}

/** Capture bounded output identities once; later range reads verify only their blocks. */
export async function verifiedResources(root: string, files: Map<string, string | Buffer>): Promise<Map<string, VerifiedResource>> {
  const result = new Map<string, VerifiedResource>();
  for (const [name, content] of files) {
    const file = resolve(root, name);
    const path = relative(root, file);
    if (!path || isAbsolute(path) || path === '..' || path.startsWith(`..${sep}`) || await realpath(file) !== file) throw new Error('invalid verified resource path');
    const expected = typeof content === 'string' ? Buffer.from(content) : content;
    if (expected.length > maximumBytes) throw new Error('verified resource exceeds its serving limit');
    const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const before = await handle.stat({ bigint: true });
      if (!before.isFile() || before.nlink !== 1n) throw new Error('verified resource is not ordinary output');
      if (before.size !== BigInt(expected.length)) throw new Error(`site is stale or modified: ${name}`);
      const fingerprint = identity(before);
      const bytes = await readBytes(handle, 0, expected.length + 1);
      if (!bytes.equals(expected)) throw new Error(`site is stale or modified: ${name}`);
      await ordinary(file, handle, fingerprint);
      const blocks: string[] = [];
      for (let offset = 0; offset < bytes.length; offset += blockBytes) blocks.push(digest(bytes.subarray(offset, offset + blockBytes)));
      result.set(name, resource(file, bytes.length, fingerprint, digest(bytes), blocks));
    } finally { await handle.close(); }
  }
  return result;
}
