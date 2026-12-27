import { spawn } from 'node:child_process';
import { buildSite } from '../packages/core/dist/index.js';
import { prepareShowcase } from './showcase-project.ts';

const project = await prepareShowcase();
const output = 'artifacts/site';
await buildSite(project, output);
const child = spawn(process.execPath, ['packages/cli/dist/index.js', 'preview', '--project', project, '--site', output], { stdio: 'inherit' });
let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => { stopping = true; child.kill(signal); });
const exit = await new Promise<number>((done, fail) => {
  child.once('error', fail);
  child.once('exit', (code, signal) => done(code ?? (signal && stopping ? 0 : 1)));
});
process.exitCode = exit;
