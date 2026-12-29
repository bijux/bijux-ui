import assert from 'node:assert/strict';
import fs, { mkdir, mkdtemp, realpath, stat, utimes, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { resolve } from 'node:path';
import { mock, test } from 'node:test';
import { buildSite } from '@bijux/ui-core';
import { previewSite } from '@bijux/ui-cli/dist/preview.js';

async function fixture(): Promise<{ project: string; video: Buffer }> {
  await mkdir('artifacts/preview-range-tests', { recursive: true });
  const project = await mkdtemp(resolve('artifacts/preview-range-tests/site-'));
  await mkdir(resolve(project, 'docs'));
  const video = Buffer.alloc(8 * 1024 * 1024, 17);
  video.write('ftyp', 4);
  await writeFile(resolve(project, 'docs/clip.mp4'), video);
  await writeFile(resolve(project, 'docs/index.md'), '# Range preview\n\n<figure><video controls aria-label="Controlled media"><source src="clip.mp4" type="video/mp4"></video><figcaption>Controlled media fixture; no decoder or media-content qualification.</figcaption></figure>\n');
  await buildSite(project, 'artifacts/site');
  return { project, video };
}

test('twenty short ranges do not reread the complete media; HEAD and unsatisfiable ranges read no bytes', async (context) => {
  const { project, video } = await fixture();
  const preview = await previewSite(project, 'artifacts/site', 0);
  context.after(() => new Promise<void>((done, fail) => preview.server.close((error) => error ? fail(error) : done())));
  const media = await realpath(resolve(project, 'artifacts/site/clip.mp4'));
  let bytes = 0;
  const originalRead = fs.readFile;
  const fileRead = mock.method(fs, 'readFile', (async (...arguments_: Parameters<typeof fs.readFile>) => {
    const result = await Reflect.apply(originalRead, fs, arguments_);
    if (String(arguments_[0]) === media) bytes += Buffer.byteLength(result);
    return result;
  }) as typeof fs.readFile);
  const originalOpen = fs.open;
  const fileOpen = mock.method(fs, 'open', (async (...arguments_: Parameters<typeof fs.open>) => {
    const handle = await Reflect.apply(originalOpen, fs, arguments_);
    if (String(arguments_[0]) === media) {
      const read = handle.read.bind(handle);
      handle.read = (async (...values: unknown[]) => {
        const result = await Reflect.apply(read, handle, values);
        bytes += result.bytesRead;
        return result;
      }) as typeof handle.read;
    }
    return handle;
  }) as typeof fs.open);
  syncBuiltinESMExports();
  context.after(() => { fileRead.mock.restore(); fileOpen.mock.restore(); syncBuiltinESMExports(); });
  for (let index = 0; index < 20; index += 1) {
    const response = await fetch(`${preview.url}clip.mp4`, { headers: { Range: 'bytes=128-159' } });
    assert.equal(response.status, 206);
    assert.equal(response.headers.get('content-range'), `bytes 128-159/${video.length}`);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), video.subarray(128, 160));
  }
  const afterRanges = bytes;
  const head = await fetch(`${preview.url}clip.mp4`, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get('content-length'), String(video.length));
  assert.equal((await head.arrayBuffer()).byteLength, 0);
  const unsatisfiable = await fetch(`${preview.url}clip.mp4`, { headers: { Range: `bytes=${video.length}-` } });
  assert.equal(unsatisfiable.status, 416);
  assert.equal(unsatisfiable.headers.get('content-range'), `bytes */${video.length}`);
  const metadataOnlyReadBytes = bytes - afterRanges;
  assert.equal(metadataOnlyReadBytes, 0, 'metadata-only requests must not reread media bytes');
  const suffix = await fetch(`${preview.url}clip.mp4`, { headers: { Range: 'bytes=-17' } });
  assert.equal(suffix.status, 206);
  assert.deepEqual(Buffer.from(await suffix.arrayBuffer()), video.subarray(video.length - 17));
  context.diagnostic(JSON.stringify({ mediaBytes: video.length, shortRanges: 20, readBytes: bytes, metadataOnlyReadBytes }));
  assert.ok(bytes <= 2 * 1024 * 1024, `read ${bytes} bytes for twenty short ranges and one suffix of an ${video.length}-byte file`);
});

test('a changed unrequested media region refuses ranges and HEAD even when size and modification time are retained', async (context) => {
  const { project, video } = await fixture();
  const preview = await previewSite(project, 'artifacts/site', 0);
  context.after(() => new Promise<void>((done, fail) => preview.server.close((error) => error ? fail(error) : done())));
  const media = await realpath(resolve(project, 'artifacts/site/clip.mp4'));
  const before = await stat(media);
  video[video.length - 1] = 23;
  await writeFile(media, video);
  await utimes(media, before.atime, before.mtime);
  assert.equal((await stat(media)).size, before.size);
  const range = await fetch(`${preview.url}clip.mp4`, { headers: { Range: 'bytes=128-159' } });
  assert.equal(range.status, 404);
  assert.equal((await range.arrayBuffer()).byteLength, 0);
  assert.equal((await fetch(`${preview.url}clip.mp4`, { method: 'HEAD' })).status, 404);
});

test('corrupted returned range bytes are refused even while filesystem identity is unchanged', async (context) => {
  const { project } = await fixture();
  const preview = await previewSite(project, 'artifacts/site', 0);
  context.after(() => new Promise<void>((done, fail) => preview.server.close((error) => error ? fail(error) : done())));
  const media = await realpath(resolve(project, 'artifacts/site/clip.mp4'));
  const original = fs.open;
  let corrupted = false;
  const observer = mock.method(fs, 'open', (async (...arguments_: Parameters<typeof fs.open>) => {
    const handle = await Reflect.apply(original, fs, arguments_);
    if (String(arguments_[0]) === media) {
      const read = handle.read.bind(handle);
      handle.read = (async (...values: unknown[]) => {
        const result = await Reflect.apply(read, handle, values);
        if (result.bytesRead) {
          const bytes = values[0] as Buffer;
          const offset = values[1] as number;
          bytes[offset] = (bytes[offset] ?? 0) ^ 255;
          corrupted = true;
        }
        return result;
      }) as typeof handle.read;
    }
    return handle;
  }) as typeof fs.open);
  syncBuiltinESMExports();
  context.after(() => { observer.mock.restore(); syncBuiltinESMExports(); });
  const response = await fetch(`${preview.url}clip.mp4`, { headers: { Range: 'bytes=128-159' } });
  assert.ok(corrupted);
  assert.equal(response.status, 404);
  assert.equal((await response.arrayBuffer()).byteLength, 0);
});
