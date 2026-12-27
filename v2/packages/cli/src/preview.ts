import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { createHash } from 'node:crypto';
import { lstat, readFile, realpath } from 'node:fs/promises';
import { extname, isAbsolute, relative, resolve, sep } from 'node:path';
import { checkSite, diagnosticPreview, planSite, siteSettings } from '@bijux/ui-core';

const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.mp4': 'video/mp4', '.vtt': 'text/vtt; charset=utf-8',
};

async function respond(request: IncomingMessage, response: ServerResponse, root: string, basePath: string, expected: Map<string, string>): Promise<void> {
  try {
    if (request.method !== 'GET' && request.method !== 'HEAD') { response.writeHead(405, { Allow: 'GET, HEAD' }).end(); return; }
    const rawPath = (request.url ?? '').split('?')[0] ?? '';
    const path = decodeURIComponent(rawPath);
    if (!path.startsWith(basePath) || path.includes('\\') || path.includes('\0')) throw new Error('invalid path');
    const parts = path.slice(basePath.length).split('/');
    if (parts.some((part) => part === '.' || part === '..' || part.startsWith('.'))) throw new Error('invalid path');
    if (!parts[parts.length - 1]) parts[parts.length - 1] = 'index.html';
    if (parts.some((part) => !part)) throw new Error('invalid path');
    const digest = expected.get(parts.join('/'));
    if (!digest) throw new Error('file is not part of the verified site');
    let current = root;
    for (const part of parts) {
      current = resolve(current, part);
      const pathFromRoot = relative(root, current);
      if (!pathFromRoot || isAbsolute(pathFromRoot) || pathFromRoot === '..' || pathFromRoot.startsWith(`..${sep}`)) throw new Error('invalid path');
      if ((await lstat(current)).isSymbolicLink()) throw new Error('symlink is not served');
    }
    const info = await lstat(current);
    if (!info.isFile() || info.size > 52_428_800 || await realpath(current) !== current) throw new Error('unsupported file');
    const content = await readFile(current);
    if (createHash('sha256').update(content).digest('hex') !== digest) throw new Error('site file changed after verification');
    const headers: Record<string, string> = {
      'Content-Type': types[extname(current).toLowerCase()] ?? 'application/octet-stream',
      'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store', 'Accept-Ranges': 'bytes',
    };
    let start = 0;
    let end = content.length - 1;
    let status = 200;
    if (request.headers.range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(request.headers.range);
      if (!match || (!match[1] && !match[2]) || content.length === 0) { response.writeHead(416, { 'Content-Range': `bytes */${content.length}` }).end(); return; }
      if (!match[1]) {
        const suffix = Number(match[2]);
        if (!Number.isSafeInteger(suffix) || suffix <= 0) { response.writeHead(416, { 'Content-Range': `bytes */${content.length}` }).end(); return; }
        start = Math.max(0, content.length - suffix);
      } else {
        start = Number(match[1]);
        end = match[2] ? Math.min(Number(match[2]), end) : end;
      }
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= content.length) { response.writeHead(416, { 'Content-Range': `bytes */${content.length}` }).end(); return; }
      status = 206;
      headers['Content-Range'] = `bytes ${start}-${end}/${content.length}`;
    }
    const body = content.subarray(start, end + 1);
    headers['Content-Length'] = String(body.length);
    response.writeHead(status, headers).end(request.method === 'HEAD' ? undefined : body);
  } catch {
    response.writeHead(404, { 'Cache-Control': 'no-store' }).end();
  }
}

/** Serve a verified local build on loopback; this is not a production server. */
export async function previewSite(project: string, site: string, port: number): Promise<{ server: Server; url: string }> {
  if (!Number.isSafeInteger(port) || port < 0 || port > 65535) throw new Error('preview port must be between 0 and 65535');
  const plan = await planSite(project);
  await checkSite(project, site);
  const { basePath } = await siteSettings(project);
  const root = await realpath(resolve(project, site));
  const expected = new Map(plan.outputs.map(({ path, sha256 }) => [path, sha256]));
  const server = createServer((request, response) => { void respond(request, response, root, basePath, expected); });
  await new Promise<void>((done, fail) => {
    server.once('error', fail);
    server.listen(port, '127.0.0.1', () => { server.off('error', fail); done(); });
  });
  const address = server.address();
  if (!address || typeof address === 'string') { server.close(); throw new Error('preview server did not bind'); }
  return { server, url: `http://127.0.0.1:${address.port}${basePath}` };
}

/** Serve an explicitly incomplete snapshot without writing a build artifact. */
export async function previewDiagnostic(project: string, source: string, port: number): Promise<{ server: Server; url: string; rendered: number }> {
  if (!Number.isSafeInteger(port) || port < 0 || port > 65535) throw new Error('preview port must be between 0 and 65535');
  const snapshot = await diagnosticPreview(project, source);
  const server = createServer((request, response) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') { response.writeHead(405, { Allow: 'GET, HEAD' }).end(); return; }
    let path: string;
    try { path = decodeURIComponent((request.url ?? '').split('?')[0] ?? ''); } catch { response.writeHead(404).end(); return; }
    const content = snapshot.pages.get(path) ?? snapshot.assets.get(path);
    if (content === undefined) { response.writeHead(404, { 'Cache-Control': 'no-store' }).end(); return; }
    response.writeHead(200, {
      'Content-Type': snapshot.assets.has(path) ? (types[extname(path).toLowerCase()] ?? 'application/octet-stream') : path.endsWith('.css') ? 'text/css; charset=utf-8' : 'text/html; charset=utf-8',
      'Content-Security-Policy': "default-src 'none'; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store', 'Content-Length': String(Buffer.byteLength(content)),
    }).end(request.method === 'HEAD' ? undefined : content);
  });
  await new Promise<void>((done, fail) => {
    server.once('error', fail);
    server.listen(port, '127.0.0.1', () => { server.off('error', fail); done(); });
  });
  const address = server.address();
  if (!address || typeof address === 'string') { server.close(); throw new Error('preview server did not bind'); }
  return { server, url: `http://127.0.0.1:${address.port}/`, rendered: snapshot.rendered.length };
}
