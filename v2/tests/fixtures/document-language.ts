import { mkdir, mkdtemp, realpath, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

export async function languageConsumer(language: string | null = 'sv'): Promise<string> {
  const parent = resolve('artifacts/document-language-controls');
  await mkdir(parent, { recursive: true });
  const project = await realpath(await mkdtemp(resolve(parent, 'consumer-')));
  await mkdir(resolve(project, 'docs'));
  await writeFile(resolve(project, 'package.json'), JSON.stringify({ bijux: { docs: { title: 'Svensk dokumentation',
    ...(language === null ? {} : { language }), base_path: '/preview/',
    navigation: [{ label: 'Artiklar', children: [{ label: 'Engelsk artikel', page: 'english.md' }] }],
    redirects: [{ from: 'old.md', to: 'english.md' }] } } }));
  await writeFile(resolve(project, 'docs/index.md'), '# Svensk sida\n\n## <span lang="zh">中文标题</span>\n\nSvenskt innehåll.\n\n```text\nEtt exempel\n```\n');
  await writeFile(resolve(project, 'docs/english.md'), '---\ntitle: English article\nlanguage: en\n---\n# English article\n\nEnglish content.\n');
  return project;
}
