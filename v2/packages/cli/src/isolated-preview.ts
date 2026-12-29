/** Explicit loopback-only preview of an independently isolated, pinned active bundle. */
import { createHash } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { extname, isAbsolute, relative, resolve, sep } from 'node:path';
import { verifiedSite } from '@bijux/ui-core';
import { respond } from './preview.js';

const hash = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');
const types: Record<string, string> = { '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8',
  '.css':'text/css; charset=utf-8', '.png':'image/png', '.jpg':'image/jpeg', '.jpeg':'image/jpeg', '.json':'application/json' };
const digest = /^[a-f0-9]{64}$/;

async function ordinary(path: string): Promise<void> {
  const absolute = resolve(path);
  for (let current = absolute;; current = resolve(current, '..')) {
    const info = await lstat(current);
    if (info.isSymbolicLink()) throw new Error('isolated asset paths must not contain symlinks');
    if (current === resolve(current, '..')) break;
  }
}

async function physicalBytes(file: string, limit: number): Promise<Buffer> {
  await ordinary(file);
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const before = await handle.stat({ bigint: true });
    if (!before.isFile() || before.nlink !== 1n || before.size > BigInt(limit) || await realpath(file) !== file) throw new Error('isolated file is not a bounded physical file');
    const size = Number(before.size); const output = Buffer.alloc(size + 1); let count = 0;
    while (count < output.length) { const part = await handle.read(output, count, output.length - count, count); if (!part.bytesRead) break; count += part.bytesRead; }
    const after = await handle.stat({ bigint: true }); const path = await lstat(file, { bigint: true });
    const same = (left: typeof before, right: typeof before): boolean => left.dev === right.dev && left.ino === right.ino && left.mode === right.mode && left.nlink === right.nlink && left.size === right.size && left.mtimeNs === right.mtimeNs && left.ctimeNs === right.ctimeNs;
    if (count !== size || !same(before, after) || !same(before, path) || await realpath(file) !== file) throw new Error('isolated file changed during capture');
    return output.subarray(0, count);
  } finally { await handle.close(); }
}

async function bundle(rootInput: string, manifestInput: string, expected: string): Promise<Map<string, Buffer>> {
  const root = resolve(rootInput); const manifest = resolve(manifestInput);
  if (!digest.test(expected)) throw new Error('isolated manifest requires a SHA-256');
  await ordinary(root); await ordinary(manifest);
  if (!(await lstat(root)).isDirectory() || !(await lstat(manifest)).isFile()) throw new Error('isolated source is not physical');
  const raw = await physicalBytes(manifest, 1_048_576);
  if (raw.length > 1_048_576 || hash(raw) !== expected) throw new Error('isolated manifest differs from its admitted SHA-256');
  const value: unknown = JSON.parse(raw.toString('utf8'));
  if (!value || typeof value !== 'object' || !('files' in value) || !Array.isArray(value.files)
      || value.files.length < 1 || value.files.length > 512) throw new Error('isolated manifest population is invalid');
  const result = new Map<string, Buffer>(); let total = 0;
  for (const row of value.files) {
    if (!row || typeof row !== 'object' || typeof row.path !== 'string' || !row.path.startsWith('docs/')
        || typeof row.sha256 !== 'string' || !digest.test(row.sha256)
        || !Number.isSafeInteger(row.bytes) || row.bytes < 0) throw new Error('isolated asset identity is invalid');
    const name = row.path.slice(5); const parts = name.split('/');
    if (!name || parts.some((part: string) => !part || part === '.' || part === '..' || part.startsWith('.') || !/^[A-Za-z0-9_.-]+$/.test(part))) throw new Error('isolated asset path is invalid');
    const url = '/' + name; if (result.has(url)) throw new Error('duplicate isolated asset path');
    const file = resolve(root, name); const rel = relative(root, file);
    if (!rel || isAbsolute(rel) || rel === '..' || rel.startsWith(`..${sep}`)) throw new Error('isolated asset escaped its root');
    await ordinary(file); const info = await lstat(file);
    if (!info.isFile() || info.nlink !== 1 || info.size !== row.bytes) throw new Error('isolated asset size or type differs');
    total += info.size; if (total > 134_217_728) throw new Error('isolated assets exceed their total byte bound');
    const bytes = await physicalBytes(file, row.bytes);
    if (bytes.length !== row.bytes || hash(bytes) !== row.sha256) throw new Error('isolated asset differs from its manifest');
    result.set(url, bytes);
  }
  return result;
}

async function listen(server: Server, port: number): Promise<number> {
  await new Promise<void>((done, fail) => { server.once('error', fail); server.listen(port, '127.0.0.1', () => { server.off('error', fail); done(); }); });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('isolated preview did not bind');
  return address.port;
}

export async function previewIsolatedSite(project: string, site: string, root: string, manifest: string, manifestSha256: string,
  target: string, marker: string, entry: string, port = 0, frameTitle = 'Interactive content'): Promise<{ server: Server; assets: Server; url: string; assetOrigin: string; responseSha256: string }> {
  if (!Number.isSafeInteger(port) || port < 0 || port > 65535) throw new Error('preview port is invalid');
  if (!frameTitle.trim() || frameTitle.length > 160 || /[\u0000-\u001f\u007f]/.test(frameTitle)) throw new Error('isolated frame title is invalid');
  if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(marker) || !/^[A-Za-z0-9_./-]+\.html$/.test(target)
      || target.split('/').some((part) => !part || part === '.' || part === '..' || part.startsWith('.'))
      || !/^\/[A-Za-z0-9_./-]+\.html$/.test(entry) || entry.slice(1).split('/').some((part) => !part || part === '.' || part === '..' || part.startsWith('.'))) throw new Error('isolated preview target or entry is invalid');
  const files = await bundle(root, manifest, manifestSha256);
  if (!files.has(entry)) throw new Error('isolated entry is not in the admitted manifest');
  const verified = await verifiedSite(project, site);
  const original = verified.resource(target);
  if (!original || original.size > 1_048_576) throw new Error('isolated target page is unavailable or too large');
  const raw = await original.read(0, original.size - 1); const originalSha = hash(raw);
  const token = `<div id="${marker}"></div>`;
  const html = raw.toString('utf8');
  if (html.split(token).length !== 2) throw new Error('isolated target must contain exactly one explicit marker');
  let parentPort = 0;
  let assetOrigin = '';
  const assets = createServer((request, response) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') { response.writeHead(405).end(); return; }
    let name: string; try { name = new URL(request.url ?? '', 'http://127.0.0.1').pathname; } catch { response.writeHead(404).end(); return; }
    const bytes = files.get(name); if (!bytes) { response.writeHead(404).end(); return; }
    response.writeHead(200, { 'Content-Type': types[extname(name).toLowerCase()] ?? 'application/octet-stream',
      'Content-Length': String(bytes.length), 'Access-Control-Allow-Origin': '*', 'Cross-Origin-Resource-Policy': 'cross-origin',
      'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow',
      'Content-Security-Policy': `sandbox allow-scripts; default-src 'none'; script-src ${assetOrigin} 'unsafe-inline'; style-src ${assetOrigin} 'unsafe-inline'; img-src ${assetOrigin} data:; connect-src ${assetOrigin}; frame-ancestors http://127.0.0.1:${parentPort}; base-uri 'none'; form-action 'none'` });
    response.end(request.method === 'HEAD' ? undefined : bytes);
  });
  let server: Server | undefined;
  try {
    const assetPort = await listen(assets, 0); assetOrigin = `http://127.0.0.1:${assetPort}`;
    const title = frameTitle.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const iframe = `<a href="${assetOrigin}${entry}" target="_blank" rel="noopener noreferrer">Open ${title} in a new tab</a><iframe title="${title}" sandbox="allow-scripts" referrerpolicy="no-referrer" src="${assetOrigin}${entry}" width="100%" height="740"></iframe>`;
    const derived = Buffer.from(html.replace(token, iframe));
    const transformed = { size: derived.length, inspect: () => original.inspect(), read: async (start: number, end: number) => {
      const current = await original.read(0, original.size - 1);
      if (hash(current) !== originalSha) throw new Error('isolated preview source changed');
      return derived.subarray(start, end + 1);
    } };
    server = createServer((request, response) => {
      response.setHeader('X-Robots-Tag', 'noindex, nofollow');
      response.setHeader('Content-Security-Policy', `frame-src ${assetOrigin}; base-uri 'none'; form-action 'none'`);
      void respond(request, response, verified.plan.basePath, (name) => name === target ? transformed : verified.resource(name));
    });
    parentPort = await listen(server, port);
    server.on('close', () => assets.close());
    return { server, assets, url: `http://127.0.0.1:${parentPort}${verified.plan.basePath}`, assetOrigin, responseSha256: hash(derived) };
  } catch (error) { server?.close(); assets.close(); throw error; }
}
