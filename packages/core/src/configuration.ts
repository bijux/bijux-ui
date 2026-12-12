import { lstat, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Read the currently supported, declarative package.json documentation setting. */
export async function siteTitle(project: string): Promise<string> {
  const file = resolve(project, 'package.json');
  try {
    if (!(await lstat(file)).isFile()) throw new Error('package.json must be a regular file');
  } catch (error: unknown) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return 'Documentation';
    throw error;
  }
  const manifest: unknown = JSON.parse(await readFile(file, 'utf8'));
  if (!isRecord(manifest)) throw new Error('package.json must contain an object');
  if (manifest.bijux === undefined) return 'Documentation';
  if (!isRecord(manifest.bijux)) throw new Error('bijux must be an object');
  const docs = manifest.bijux.docs;
  if (docs === undefined) return 'Documentation';
  if (!isRecord(docs)) throw new Error('bijux.docs must be an object');
  const unsupported = Object.keys(docs).filter((key) => key !== 'title');
  if (unsupported.length) throw new Error(`unsupported bijux.docs fields: ${unsupported.join(', ')}`);
  if (docs.title === undefined) return 'Documentation';
  if (typeof docs.title !== 'string' || docs.title.trim() === '' || docs.title.length > 200) {
    throw new Error('bijux.docs.title must be a nonempty string of at most 200 characters');
  }
  return docs.title;
}
