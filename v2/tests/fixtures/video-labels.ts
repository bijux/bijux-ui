import { mkdir, mkdtemp, realpath, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

/** A local media header qualifies routing and labels, without claiming decoded playback. */
export async function videoConsumer(markup: string): Promise<string> {
  const parent = resolve('artifacts/video-name-controls');
  await mkdir(parent, { recursive: true });
  const project = await realpath(await mkdtemp(resolve(parent, 'consumer-')));
  await mkdir(resolve(project, 'docs'));
  await writeFile(resolve(project, 'docs/clip.mp4'), Buffer.from('000000186674797069736f6d0000000069736f6d69736f32', 'hex'));
  await writeFile(resolve(project, 'docs/index.md'), `# Local media\n\n${markup}\n`);
  return project;
}

export const namedVideos = '<span id="lake">Lake clip</span>\n\n'
  + '<video id="single" controls aria-labelledby="lake" src="clip.mp4"></video>\n\n'
  + '<span id="region">Nordic</span><span id="evidence">evidence</span>\n\n'
  + '<video id="multiple" controls aria-labelledby="region evidence" src="clip.mp4"></video>\n\n'
  + '<video id="explicit" controls aria-label="Field clip" src="clip.mp4"></video>\n\n'
  + '<span id="alternative" aria-label="Alternative clip"></span><video id="label-alternative" controls aria-labelledby="alternative" src="clip.mp4"></video>\n\n'
  + '<span id="hidden-label" aria-hidden="true">Hidden label text</span><video id="label-hidden" controls aria-labelledby="hidden-label" src="clip.mp4"></video>\n';
