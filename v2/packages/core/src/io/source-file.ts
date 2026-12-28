import { constants } from 'node:fs';
import { open } from 'node:fs/promises';

export type SourceReader = (file: string, expectedSize: number) => Promise<Buffer>;

async function boundedRead(file: string, expectedSize: number): Promise<Buffer> {
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const before = await handle.stat();
    if (!before.isFile() || before.size !== expectedSize) throw new Error(`source changed before reading: ${file}`);
    const bytes = Buffer.alloc(expectedSize + 1);
    let length = 0;
    while (length < bytes.length) {
      const { bytesRead } = await handle.read(bytes, length, bytes.length - length, length);
      if (!bytesRead) break;
      length += bytesRead;
    }
    const after = await handle.stat();
    if (!after.isFile() || after.size !== expectedSize) throw new Error(`source changed while reading: ${file}`);
    return bytes.subarray(0, length);
  } finally {
    await handle.close();
  }
}

/** Bound allocation and verify captured bytes independently of a prior census. */
export async function readSourceFile(file: string, expectedSize: number, read: SourceReader = boundedRead): Promise<Buffer> {
  if (!Number.isSafeInteger(expectedSize) || expectedSize < 0 || expectedSize > 10_485_760) throw new Error('source size exceeds the admitted file limit');
  const bytes = await read(file, expectedSize);
  if (!Buffer.isBuffer(bytes) || bytes.length !== expectedSize) throw new Error(`source size changed while reading: ${file}`);
  return bytes;
}
