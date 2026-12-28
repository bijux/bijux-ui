import type { Dirent } from 'node:fs';
import { lstat, opendir, realpath } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { posix } from 'node:path';
import { containsReincludedFile, excludedByScope, type PublicationScope } from '../configuration/scope.js';
import { documentOutput } from '../navigation/routes.js';
import { documentDirectory, documentPath } from './document-path.js';
import { readSourceFile, type SourceReader } from '../io/source-file.js';

export interface DocumentSource {
  path: string;
  output: string;
  content: string;
}

export interface ImageSource {
  path: string;
  content: Buffer;
}

export interface VideoSource {
  path: string;
  content: Buffer;
}

export interface CaptionSource {
  path: string;
  content: Buffer;
}

export interface ExcludedSource { path: string; kind: 'directory' | 'file' | 'symlink' | 'other' }

export function imageMatches(path: string, data: Buffer): boolean {
  const extension = posix.extname(path).toLowerCase();
  if (extension === '.png') return data.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'));
  if (extension === '.jpg' || extension === '.jpeg') return data.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'));
  if (extension === '.gif') return ['GIF87a', 'GIF89a'].some((marker) => data.subarray(0, 6).equals(Buffer.from(marker, 'ascii')));
  if (extension === '.webp') return data.length >= 12 && data.subarray(0, 4).equals(Buffer.from('RIFF', 'ascii')) && data.subarray(8, 12).equals(Buffer.from('WEBP', 'ascii'));
  return false;
}

function inside(root: string, child: string): boolean {
  const path = relative(root, child);
  return path !== '' && !isAbsolute(path) && path !== '..' && !path.startsWith(`..${sep}`);
}

/** Discover a bounded, deterministic Markdown tree without following symlinks. */
export async function discoverContent(project: string, directory: string, scope: PublicationScope, read?: SourceReader): Promise<{ documents: DocumentSource[]; images: ImageSource[]; videos: VideoSource[]; captions: CaptionSource[]; excluded: ExcludedSource[]; hidden: ExcludedSource[] }> {
  const root = await realpath(project);
  const source = resolve(root, directory);
  if (!inside(root, source)) {
    throw new Error('source directory must be a real directory inside the project');
  }
  let component = root;
  for (const name of relative(root, source).split(sep)) {
    component = resolve(component, name);
    const info = await lstat(component);
    if (info.isSymbolicLink() || !info.isDirectory()) throw new Error('source directory must contain only real directories inside the project without symlinks');
  }
  const actual = await realpath(source);
  if (actual !== source) throw new Error('source directory must be a real directory inside the project');
  const artifacts = resolve(root, 'artifacts');
  if (actual === artifacts || inside(artifacts, actual)) throw new Error('source cannot be inside artifacts');
  const documents: DocumentSource[] = [];
  const images: ImageSource[] = [];
  const videos: VideoSource[] = [];
  const captions: CaptionSource[] = [];
  const excluded: ExcludedSource[] = [];
  const hidden: ExcludedSource[] = [];
  let total = 0;
  let imageBytes = 0;
  let videoBytes = 0;
  let captionBytes = 0;
  let entriesSeen = 0;
  const walk = async (parent: string, prefix: string, depth: number): Promise<void> => {
    if (depth > 20) throw new Error('documentation tree exceeds maximum depth');
    const entries: Dirent[] = [];
    for await (const entry of await opendir(parent)) {
      entriesSeen += 1;
      if (entriesSeen > 20_000) throw new Error('documentation entry census exceeds the 20000-entry limit');
      entries.push(entry);
    }
    entries.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
    for (const entry of entries) {
      const path = prefix ? `${prefix}/${entry.name}` : entry.name;
      const file = resolve(parent, entry.name);
      if (excludedByScope(scope.exclude, path, entry.isDirectory()) && !(entry.isDirectory() && containsReincludedFile(scope.exclude, path))) {
        excluded.push({ path, kind: entry.isDirectory() ? 'directory' : entry.isFile() ? 'file' : entry.isSymbolicLink() ? 'symlink' : 'other' });
        continue;
      }
      if (entry.name.startsWith('.')) {
        hidden.push({ path, kind: entry.isDirectory() ? 'directory' : entry.isFile() ? 'file' : entry.isSymbolicLink() ? 'symlink' : 'other' });
        continue;
      }
      if (entry.isSymbolicLink()) throw new Error(`symlink in documentation source: ${path}`);
      if (entry.isDirectory()) {
        if (!documentDirectory(path)) throw new Error(`unsupported documentation directory: ${path}`);
        await walk(file, path, depth + 1);
      } else if (entry.isFile() && entry.name.endsWith('.md')) {
        if (!documentPath(path)) throw new Error(`unsupported documentation filename: ${path}`);
        const info = await lstat(file);
        total += info.size;
        if (info.size > 1_048_576 || total > 20_971_520 || documents.length >= 1000) throw new Error('documentation source exceeds size or page limit');
        const output = documentOutput(path);
        const bytes = await readSourceFile(file, info.size, read);
        if (bytes.length !== info.size) throw new Error(`documentation changed during discovery: ${path}`);
        let content: string;
        try { content = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); }
        catch { throw new Error(`invalid documentation UTF-8: ${path}`); }
        documents.push({ path, output, content });
      } else if (entry.isFile() && /\.(?:png|jpe?g|gif|webp)$/i.test(entry.name)) {
        if (!/^[A-Za-z0-9_.-]+$/.test(entry.name)) throw new Error(`unsupported image filename: ${path}`);
        const info = await lstat(file);
        imageBytes += info.size;
        if (info.size > 10_485_760 || imageBytes > 52_428_800 || images.length >= 1000) throw new Error('documentation images exceed size or count limit');
        const content = await readSourceFile(file, info.size, read);
        if (!imageMatches(path, content)) throw new Error(`image signature does not match extension: ${path}`);
        images.push({ path, content });
      } else if (entry.isFile() && /\.mp4$/i.test(entry.name)) {
        if (!/^[A-Za-z0-9_.-]+$/.test(entry.name)) throw new Error(`unsupported video filename: ${path}`);
        const info = await lstat(file);
        videoBytes += info.size;
        if (info.size > 10_485_760 || videoBytes > 52_428_800 || videos.length >= 1000) throw new Error('documentation videos exceed size or count limit');
        const content = await readSourceFile(file, info.size, read);
        if (content.length < 12 || !content.subarray(4, 8).equals(Buffer.from('ftyp', 'ascii'))) throw new Error(`video signature does not match extension: ${path}`);
        videos.push({ path, content });
      } else if (entry.isFile() && /\.vtt$/i.test(entry.name)) {
        if (!/^[A-Za-z0-9_.-]+$/.test(entry.name)) throw new Error(`unsupported caption filename: ${path}`);
        const info = await lstat(file);
        captionBytes += info.size;
        if (info.size > 1_048_576 || captionBytes > 10_485_760 || captions.length >= 1000) throw new Error('documentation captions exceed size or count limit');
        const content = await readSourceFile(file, info.size, read);
        let text: string;
        try { text = new TextDecoder('utf-8', { fatal: true }).decode(content); } catch { throw new Error(`invalid WebVTT encoding: ${path}`); }
        if (!/^WEBVTT(?:[ \t][^\r\n]*)?(?:\r?\n|$)/.test(text) || text.includes('\0')) throw new Error(`invalid WebVTT header: ${path}`);
        captions.push({ path, content });
      } else {
        throw new Error(`unsupported documentation input: ${path}`);
      }
    }
  };
  await walk(actual, '', 0);
  if (!documents.some((document) => document.path === 'index.md')) throw new Error('source must contain index.md');
  const routes = new Set<string>();
  for (const document of documents) {
    const route = document.output.toLowerCase();
    if (routes.has(route)) throw new Error(`duplicate documentation route: ${document.output}`);
    routes.add(route);
  }
  for (const asset of [...images, ...videos, ...captions]) {
    const path = asset.path.toLowerCase();
    if (routes.has(path)) throw new Error(`duplicate documentation output: ${asset.path}`);
    routes.add(path);
  }
  return { documents, images, videos, captions, excluded, hidden };
}
