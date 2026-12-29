import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { extname } from 'node:path';
import { diagnosticPreview, verifiedSite } from '@bijux/ui-core';

const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.mp4': 'video/mp4', '.vtt': 'text/vtt; charset=utf-8',
};

export async function respond(request: IncomingMessage, response: ServerResponse, basePath: string, resourceFor: Awaited<ReturnType<typeof verifiedSite>>['resource']): Promise<void> {
  try {
    if (request.method !== 'GET' && request.method !== 'HEAD') { response.writeHead(405, { Allow: 'GET, HEAD' }).end(); return; }
    const rawPath = (request.url ?? '').split('?')[0] ?? '';
    const path = decodeURIComponent(rawPath);
    if (!path.startsWith(basePath) || path.includes('\\') || path.includes('\0')) throw new Error('invalid path');
    const parts = path.slice(basePath.length).split('/');
    if (parts.some((part) => part === '.' || part === '..' || part.startsWith('.'))) throw new Error('invalid path');
    if (!parts[parts.length - 1]) parts[parts.length - 1] = 'index.html';
    if (parts.some((part) => !part)) throw new Error('invalid path');
    const resource = resourceFor(parts.join('/'));
    if (!resource) throw new Error('file is not part of the verified site');
    await resource.inspect();
    const size = resource.size;
    const headers: Record<string, string> = {
      'Content-Type': types[extname(parts.join('/')).toLowerCase()] ?? 'application/octet-stream',
      'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store', 'Accept-Ranges': 'bytes',
    };
    let start = 0;
    let end = size - 1;
    let status = 200;
    if (request.headers.range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(request.headers.range);
      if (!match || (!match[1] && !match[2]) || size === 0) { response.writeHead(416, { 'Content-Range': `bytes */${size}` }).end(); return; }
      if (!match[1]) {
        const suffix = Number(match[2]);
        if (!Number.isSafeInteger(suffix) || suffix <= 0) { response.writeHead(416, { 'Content-Range': `bytes */${size}` }).end(); return; }
        start = Math.max(0, size - suffix);
      } else {
        start = Number(match[1]);
        end = match[2] ? Math.min(Number(match[2]), end) : end;
      }
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= size) { response.writeHead(416, { 'Content-Range': `bytes */${size}` }).end(); return; }
      status = 206;
      headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
    }
    headers['Content-Length'] = String(end - start + 1);
    const body = request.method === 'HEAD' ? undefined : await resource.read(start, end);
    response.writeHead(status, headers).end(body);
  } catch {
    response.writeHead(404, { 'Cache-Control': 'no-store' }).end();
  }
}

/** Serve a verified local build on loopback; this is not a production server. */
export async function previewSite(project: string, site: string, port: number): Promise<{ server: Server; url: string }> {
  if (!Number.isSafeInteger(port) || port < 0 || port > 65535) throw new Error('preview port must be between 0 and 65535');
  const verified = await verifiedSite(project, site);
  const basePath = verified.plan.basePath;
  const server = createServer((request, response) => { void respond(request, response, basePath, verified.resource); });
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
