import { spawn } from 'node:child_process';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { relative, resolve } from 'node:path';
import { buildSite } from '../packages/core/dist/index.js';

const parent = resolve('artifacts/showcase-previews');
await mkdir(parent, { recursive: true });
const directory = await mkdtemp(resolve(parent, 'site-'));
const output = relative(process.cwd(), resolve(directory, 'site'));
await buildSite(process.cwd(), output);
const child = spawn(process.execPath, ['packages/cli/dist/index.js', 'preview', '--project', process.cwd(), '--site', output], { stdio: 'inherit' });
let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => { stopping = true; child.kill(signal); });
const exit = await new Promise<number>((done, fail) => {
  child.once('error', fail);
  child.once('exit', (code, signal) => done(code ?? (signal && stopping ? 0 : 1)));
});
process.exitCode = exit;
