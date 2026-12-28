import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { searchConsumer } from '../fixtures/search.js';

async function search(project: string, use: (address: string) => Promise<void>): Promise<void> {
  const build = spawnSync(process.execPath, ['packages/cli/dist/index.js', 'build', '--project', project,
    '--output', 'artifacts/site'], { encoding: 'utf8' });
  expect(build.status, build.stderr).toBe(0);
  const child = spawn(process.execPath, ['packages/cli/dist/index.js', 'preview', '--project', project, '--site', 'artifacts/site']);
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
    await use(address);
  } finally {
    if (child.exitCode === null && child.signalCode === null) { child.kill('SIGTERM'); await once(child, 'exit'); }
  }
}

for (const count of [21, 41]) test(`all ${count} search matches are reachable by keyboard without duplicate or stale results`, async ({ page }, testInfo) => {
  const forward = testInfo.project.name === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab';
  const project = await searchConsumer(count);
  await search(project, async (address) => {
    await page.goto(address+'search.html');
    const input = page.locator('#site-search-query');
    const links = page.locator('#site-search-results a');
    const more = page.getByRole('button', { name: 'Show more results', exact: true });
    await input.fill('sharedneedle');
    await expect(page.locator('#site-search-status')).toHaveText(new RegExp(`^${count} results[;.]`));
    await expect(links).toHaveCount(20);
    for (let number = 1; number <= count; number++) {
      if (number > 1 && (number - 1) % 20 === 0) {
        await page.keyboard.press(forward);
        await expect(more).toBeFocused();
        await page.keyboard.press('Enter');
      } else await page.keyboard.press(forward);
      await expect(links.nth(number - 1)).toBeFocused();
      await expect(links.nth(number - 1)).toHaveText(`Record ${String(number).padStart(2, '0')}`);
    }
    await expect(links).toHaveCount(count);
    expect(new Set(await links.evaluateAll((elements) => elements.map((element) => (element as HTMLAnchorElement).href))).size).toBe(count);
    await expect(more).toBeHidden();
    await expect(page.locator('#site-search-status')).toHaveText(`${count} results.`);
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(`${address}record-${count}/`);
    await expect(page.getByRole('heading', { name: `Record ${count}`, exact: true })).toBeVisible();
    await page.goto(address+'search.html');
    await input.fill('sharedneedle');
    await more.click();
    await input.fill(`unique-${count}`);
    await expect(input).toBeFocused();
    await expect(links).toHaveCount(1);
    await expect(links).toHaveText(`Record ${count}`);
    await expect(page.locator('#site-search-status')).toHaveText('1 result.');
    await expect(more).toBeHidden();
    await input.fill('absentword');
    await expect(links).toHaveCount(0);
    await expect(page.locator('#site-search-status')).toHaveText('0 results.');
    await input.fill('');
    await expect(page.locator('#site-search-status')).toHaveText('Enter words to search the site.');
    await input.fill('a b c d e f g h i j k');
    await expect(page.locator('#site-search-status')).toHaveText('Use at most 10 search terms.');
    await expect(links).toHaveCount(0);
    await expect(more).toBeHidden();
  });
});

test('canonical Unicode spellings match in either direction while preserving displayed spelling and distinct letters', async ({ page }) => {
  const project = await searchConsumer(0);
  const composed = 'Bökesjön'; const decomposed = composed.normalize('NFD');
  await writeFile(resolve(project, 'docs/composed.md'), `# ${composed}\n`);
  await writeFile(resolve(project, 'docs/decomposed.md'), `# ${decomposed}\n`);
  await writeFile(resolve(project, 'docs/distinct.md'), '# Bokesjon\n');
  await search(project, async (address) => {
    await page.goto(address+'search.html');
    const input = page.locator('#site-search-query'); const links = page.locator('#site-search-results a');
    for (const query of [composed, decomposed, composed.toUpperCase(), decomposed.toUpperCase()]) {
      await input.fill(query);
      await expect(links).toHaveText([composed, decomposed]);
      await expect(page.locator('#site-search-status')).toHaveText('2 results.');
    }
    await input.fill('Bokesjon');
    await expect(links).toHaveText(['Bokesjon']);
    await expect(page.locator('#site-search-status')).toHaveText('1 result.');
  });
});

test('repeated queries do not lowercase the full corpus again', async ({ page }) => {
  const project = await searchConsumer(3);
  for (let number = 1; number <= 3; number++) {
    await writeFile(resolve(project, `docs/record-0${number}.md`),
      `# Record 0${number}\n\nneedle token ${'fixed corpus '.repeat(2_000)}\n`);
  }
  await page.addInitScript(() => {
    const observed = window as typeof window & { searchCorpusLowercases: number };
    observed.searchCorpusLowercases = 0;
    const lowercase = String.prototype.toLowerCase;
    String.prototype.toLowerCase = function (this: string): string {
      if (this.length > 20_000) observed.searchCorpusLowercases++;
      return lowercase.call(this);
    };
  });
  await search(project, async (address) => {
    await page.goto(address+'search.html');
    const input = page.locator('#site-search-query');
    const counter = (): Promise<number> => page.evaluate(() =>
      (window as typeof window & { searchCorpusLowercases: number }).searchCorpusLowercases);
    await input.fill('needle');
    await expect(page.locator('#site-search-results a')).toHaveText(['Record 01', 'Record 02', 'Record 03']);
    const prepared = await counter();
    expect(prepared).toBeGreaterThan(0);
    for (const query of ['needle token', 'absentword', 'RECORD 03', 'needle']) await input.fill(query);
    await expect(page.locator('#site-search-results a')).toHaveText(['Record 01', 'Record 02', 'Record 03']);
    expect(await counter()).toBe(prepared);
  });
});
