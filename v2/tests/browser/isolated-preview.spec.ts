import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, realpath, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { buildSite } from '@bijux/ui-core';
import { previewIsolatedSite } from '@bijux/ui-cli/dist/isolated-preview.js';

test('isolated interactive content is opaque in the frame and in a new tab', async ({ page, context }) => {
  await mkdir('artifacts/browser/fixtures', { recursive: true });
  const project = await realpath(await mkdtemp(resolve('artifacts/browser/fixtures/isolated-')));
  await mkdir(resolve(project, 'docs')); await mkdir(resolve(project, 'bundle')); await mkdir(resolve(project, 'artifacts'));
  await writeFile(resolve(project, 'docs/index.md'), '# Preview\n\n<div id="map"></div>\n');
  const assets = new Map([
    ['map.html', '<!doctype html><title>Map</title><p id="state">loading</p><script src="map.js"></script>'],
    ['map.js', 'fetch("data.json").then(r=>r.json()).then(x=>document.querySelector("#state").textContent=x.value)'],
    ['data.json', '{"value":"ready"}'],
  ]);
  const rows = [];
  for (const [name, value] of assets) {
    const bytes = Buffer.from(value); await writeFile(resolve(project, 'bundle', name), bytes);
    rows.push({ path:`docs/${name}`, bytes:bytes.length, sha256:createHash('sha256').update(bytes).digest('hex') });
  }
  const raw = Buffer.from(JSON.stringify({files:rows})); const manifest = resolve(project, 'manifest.json');
  await writeFile(manifest, raw); await buildSite(project, 'artifacts/site');
  const preview = await previewIsolatedSite(project, 'artifacts/site', resolve(project, 'bundle'), manifest,
    createHash('sha256').update(raw).digest('hex'), 'index.html', 'map', '/map.html', 0, 'Map');
  try {
    await page.setViewportSize({width:390, height:844});
    await page.goto(preview.url);
    const frame = page.frameLocator('iframe[title="Map"]');
    await expect(frame.locator('#state')).toHaveText('ready');
    const parentAccess = await frame.locator('body').evaluate(() => {
      try { return Boolean(window.parent.document.body); } catch (error) { return (error as Error).name; }
    });
    expect(parentAccess).toBe('SecurityError');
    const link = page.getByRole('link', {name:'Open Map in a new tab'});
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    const [popup] = await Promise.all([context.waitForEvent('page'), link.click()]);
    await expect(popup.locator('#state')).toHaveText('ready');
    const boundary = await popup.evaluate(() => {
      let storage: string; try { storage = String(window.localStorage.length); } catch (error) { storage = (error as Error).name; }
      return { opener: window.opener === null, storage };
    });
    expect(boundary).toEqual({opener:true, storage:'SecurityError'});
    await popup.close();
  } finally { await new Promise<void>((done,fail) => preview.server.close((error) => error ? fail(error) : done())); }
});
