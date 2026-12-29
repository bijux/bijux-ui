import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { resolve } from 'node:path';
import { mock, test } from 'node:test';
import { buildSite, checkSite } from '@bijux/ui-core';
import { previewSite } from '@bijux/ui-cli/dist/preview.js';

async function fixture(): Promise<string> {
  await mkdir('artifacts/preview-snapshot-tests', { recursive: true });
  const project = await mkdtemp(resolve('artifacts/preview-snapshot-tests/site-'));
  await mkdir(resolve(project, 'docs'));
  await writeFile(resolve(project, 'docs/index.md'), '# Coherent preview\n');
  await writeFile(resolve(project, 'bijux.toml'), '[docs]\nbase_path="/preview/"\n');
  await buildSite(project, 'artifacts/site');
  return project;
}

for (const mutationAt of [0, 1, 2]) test(`preview uses one checked snapshot with configuration mutation at read ${mutationAt}`, async (context) => {
  const project = await fixture();
  const manifest = resolve(project, 'bijux.toml');
  const original = fs.open;
  let reads = 0;
  const replacement = (async (...arguments_: Parameters<typeof fs.open>) => {
    const handle = await Reflect.apply(original, fs, arguments_);
    if (String(arguments_[0]) === manifest) {
      reads += 1;
      const capturedRead = reads;
      const close = handle.close.bind(handle);
      handle.close = async () => {
        await close();
        if (capturedRead === mutationAt) await writeFile(manifest, '[docs]\nbase_path="/changed/"\n');
      };
    }
    return handle;
  }) as typeof fs.open;
  const observer = mock.method(fs, 'open', replacement);
  syncBuiltinESMExports();
  context.after(() => { observer.mock.restore(); syncBuiltinESMExports(); });
  const preview = await previewSite(project, 'artifacts/site', 0);
  context.after(() => new Promise<void>((done, fail) => preview.server.close((error) => error ? fail(error) : done())));
  assert.equal(new URL(preview.url).pathname, '/preview/');
  assert.equal(reads, 1, 'one preparation supplies verification, output identities and serving base');
  const response = await fetch(preview.url);
  assert.equal(response.status, 200);
  assert.match(await response.text(), /name="bijux:base-path" content="\/preview\/"/);
  assert.equal((await fetch(new URL('/changed/', preview.url))).status, 404);
  if (mutationAt === 1) {
    assert.match(await readFile(manifest, 'utf8'), /changed/);
    await assert.rejects(checkSite(project, 'artifacts/site'), /stale|modified/);
  }
});
