import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { namedVideos, videoConsumer } from './fixtures/video-labels.js';

function cli(project: string, command: 'build' | 'check') {
  return spawnSync(process.execPath, ['packages/cli/dist/index.js', command, '--project', project,
    command === 'build' ? '--output' : '--site', 'artifacts/site'], { encoding: 'utf8' });
}

for (const [label, markup, diagnostic] of [
  ['empty label', '<span id="label"></span><video controls aria-labelledby="label" src="clip.mp4"></video>', /accessible name/],
  ['blank label', '<span id="label"> &nbsp; </span><video controls aria-labelledby="label" src="clip.mp4"></video>', /accessible name/],
  ['hidden descendant label', '<span id="label"><span aria-hidden="true">Hidden</span></span><video controls aria-labelledby="label" src="clip.mp4"></video>', /accessible name/],
  ['hidden video', '<video controls aria-label="Clip" aria-hidden="true" src="clip.mp4"></video>', /accessible name/],
  ['missing label', '<video controls aria-labelledby="missing" src="clip.mp4"></video>', /missing id/],
  ['blank explicit label', '<video controls aria-label=" " src="clip.mp4"></video>', /accessible name/],
] as const) {
  test(`public builds refuse a video with ${label}`, async () => {
    const project = await videoConsumer(markup);
    const built = cli(project, 'build');
    assert.notEqual(built.status, 0);
    assert.match(built.stderr, diagnostic);
    assert.notEqual(cli(project, 'check').status, 0);
  });
}

for (const [label, markup] of [
  ['named videos', namedVideos],
  ['empty and visible referenced labels', '<span id="empty"></span><span id="visible"><strong>Visible</strong> evidence</span><video controls aria-labelledby="empty visible" src="clip.mp4"></video>'],
  ['explicitly referenced hidden text', '<span id="label" aria-hidden="true">Hidden label text</span><video controls aria-labelledby="label" src="clip.mp4"></video>'],
  ['label text alternatives', '<span id="label" aria-label="Alternative clip"></span><video controls aria-labelledby="label" src="clip.mp4"></video>'],
] as const) {
  test(`public build and check preserve ${label}`, async () => {
    const project = await videoConsumer(markup);
    const built = cli(project, 'build');
    assert.equal(built.status, 0, built.stderr);
    const checked = cli(project, 'check');
    assert.equal(checked.status, 0, checked.stderr);
  });
}
