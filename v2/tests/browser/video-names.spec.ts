import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { expect, test, type CDPSession } from '@playwright/test';
import { namedVideos, videoConsumer } from '../fixtures/video-labels.js';

test('built videos expose usable names and distinguish an empty-label accessibility control', async ({ page, browserName }, testInfo) => {
  const project = await videoConsumer(namedVideos);
  const built = spawnSync(process.execPath, ['packages/cli/dist/index.js', 'build', '--project', project,
    '--output', 'artifacts/site'], { encoding: 'utf8' });
  expect(built.status, built.stderr).toBe(0);
  const child = spawn(process.execPath, ['packages/cli/dist/index.js', 'preview', '--project', project, '--site', 'artifacts/site']);
  let cdp: CDPSession | undefined;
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
    await page.goto(address);
    if (browserName === 'chromium') {
      cdp = await page.context().newCDPSession(page);
      await cdp.send('Accessibility.enable');
    }
    const observed: unknown[] = [];
    const nativeName = async (id: string, expected: string): Promise<void> => {
      if (!cdp) return;
      const document = await cdp.send('DOM.getDocument', { depth: 0 });
      const selected = await cdp.send('DOM.querySelector', { nodeId: document.root.nodeId, selector: `#${id}` });
      const described = await cdp.send('DOM.describeNode', { nodeId: selected.nodeId });
      const tree = await cdp.send('Accessibility.getPartialAXTree', { nodeId: selected.nodeId, fetchRelatives: false });
      const video = tree.nodes.find((node) => node.backendDOMNodeId === described.node.backendNodeId);
      expect(video).toBeDefined();
      expect(video!.ignored).toBe(false);
      expect(video!.name?.value ?? '').toBe(expected);
      observed.push({ id, expected, tree });
    };
    for (const [id, name] of [
      ['single', 'Lake clip'], ['multiple', 'Nordic evidence'], ['explicit', 'Field clip'],
      ['label-alternative', 'Alternative clip'], ['label-hidden', 'Hidden label text'],
    ]) {
      await expect(page.locator(`#${id}`)).toHaveAccessibleName(name!);
      await nativeName(id!, name!);
    }
    // This controlled DOM change is not admitted build output; it checks observation sensitivity.
    await page.locator('#lake').evaluate((element) => { element.textContent = ' '; });
    await expect(page.locator('#single')).toHaveAccessibleName('');
    await nativeName('single', '');
    if (cdp) {
      const bytes = Buffer.from(JSON.stringify(observed));
      await testInfo.attach('native-video-accessibility-tree', { body: bytes, contentType: 'application/json' });
      console.log(`Native video accessibility tree: ${bytes.toString()}`);
    }
  } finally {
    if (cdp) await cdp.detach();
    if (child.exitCode === null && child.signalCode === null) { child.kill('SIGTERM'); await once(child, 'exit'); }
  }
});
