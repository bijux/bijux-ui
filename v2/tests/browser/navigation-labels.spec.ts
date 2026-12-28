import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { once } from 'node:events';
import { expect, test } from '@playwright/test';
import { labelConsumer, literalLabels } from '../fixtures/navigation-labels.js';

for (const basePath of ['/', '/preview/']) {
  test(`nested navigation and all-pages DOM preserve literal labels at ${basePath}`, async ({ page }) => {
    const project = await labelConsumer(basePath);
    const build = spawnSync(process.execPath, ['packages/cli/dist/index.js', 'build', '--project', project,
      '--output', 'artifacts/site'], { encoding: 'utf8' });
    expect(build.status, build.stderr).toBe(0);
    const child: ChildProcessWithoutNullStreams = spawn(process.execPath, ['packages/cli/dist/index.js', 'preview',
      '--project', project, '--site', 'artifacts/site']);
    try {
      const address = await new Promise<string>((done, fail) => {
        const timer = setTimeout(() => fail(new Error('preview did not start')), 15_000);
        let output = '';
        child.stdout.setEncoding('utf8');
        child.stdout.on('data', (data: string) => {
          output += data;
          const match = /^Preview (http:\/\/127\.0\.0\.1:\d+\/[^\s]*)\n/.exec(output);
          if (match?.[1]) { clearTimeout(timer); done(match[1]); }
        });
        child.once('error', (error) => { clearTimeout(timer); fail(error); });
        child.once('exit', () => { clearTimeout(timer); fail(new Error('preview exited')); });
      });
      await page.addInitScript(() => { (globalThis as typeof globalThis & { labelExecuted?: boolean }).labelExecuted = false; });
      const unexpected: string[] = [];
      page.on('request', (request) => { if (new URL(request.url()).origin !== new URL(address).origin) unexpected.push(request.url()); });
      for (const route of ['', 'guide/page-0/', 'site-index.html']) {
        await page.goto(address + route);
        const navigation = page.locator('.site-tree');
        await expect(navigation.locator('li > span')).toHaveText(['Ordinary & research', ...literalLabels.map((label) => `Section ${label}`)]);
        await expect(navigation.locator('a')).toHaveText(literalLabels);
        for (const [index, label] of literalLabels.entries()) {
          const href = await navigation.getByRole('link', { name: label, exact: true }).getAttribute('href');
          expect(new URL(href!, page.url()).href).toBe(`${address}guide/page-${index}/#%C3%A5lder-evidence`);
        }
        await expect(page.locator('main')).toHaveCount(1);
        await expect(page.locator('script, img, [onerror]')).toHaveCount(0);
        expect(await page.evaluate(() => (globalThis as typeof globalThis & { labelExecuted?: boolean }).labelExecuted)).toBe(false);
        await expect(page.locator('body')).not.toContainText('Hidden source');
        await expect(page.locator('body')).not.toContainText('Excluded source');
      }
      const links = page.locator('main a');
      await expect(links).toHaveCount(literalLabels.length + 2);
      await expect(page.locator('main').getByRole('link', { name: 'Ordinary unlisted page', exact: true })).toHaveCount(1);
      for (const [index, label] of literalLabels.entries()) {
        const link = page.locator('main').getByRole('link', { name: label, exact: true });
        await expect(link).toHaveText(label);
        expect(new URL((await link.getAttribute('href'))!, page.url()).href).toBe(`${address}guide/page-${index}/`);
      }
      await page.locator('.site-tree').getByRole('link', { name: literalLabels[5]!, exact: true }).click();
      await expect(page).toHaveURL(`${address}guide/page-5/#%C3%A5lder-evidence`);
      await expect(page.getByRole('heading', { name: 'Ålder evidence' })).toBeVisible();
      expect(unexpected).toEqual([]);
    } finally {
      if (child.exitCode === null && child.signalCode === null) { child.kill('SIGTERM'); await once(child, 'exit'); }
    }
  });
}
