import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { appendFile, mkdir, mkdtemp, readFile, symlink, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { parse, serializeOuter, type DefaultTreeAdapterTypes } from 'parse5';

type Document = { path: string; output: string; content: string };
type Build = (input: { title: string; basePath: string; documents: Document[]; images: { path: string; content: Buffer }[]; logo?: string; navigation?: { label: string; page: string }[]; redirects?: { from: string; to: string }[]; preview?: { sourceRevision: string; imageDigest: string; workflowUrl: string; limitations: string[] } }, staging: string, output: string) => Promise<void>;
const moduleUrl = pathToFileURL(resolve('packages/core/dist/rendering/starlight/build.js')).href;
const { buildStarlight } = await import(moduleUrl) as { buildStarlight: Build };
const verifiedUrl = pathToFileURL(resolve('packages/core/dist/rendering/starlight/verified.js')).href;
const resourcesUrl = pathToFileURL(resolve('packages/core/dist/rendering/starlight/resources.js')).href;
const { validateSiteResources } = await import(resourcesUrl) as { validateSiteResources: (output: string, basePath: string) => Promise<void> };
const discoveryUrl = pathToFileURL(resolve('packages/core/dist/rendering/starlight/discovery.js')).href;
const { validatePreviewDiscovery } = await import(discoveryUrl) as { validatePreviewDiscovery: (output: string) => Promise<void> };
const linksUrl = pathToFileURL(resolve('packages/core/dist/rendering/starlight/site-links.js')).href;
const { validateSiteLinks } = await import(linksUrl) as { validateSiteLinks: (output: string, basePath: string) => Promise<void> };
const projectUrl = pathToFileURL(resolve('packages/core/dist/rendering/starlight/project.js')).href;
const { buildStarlightProject, checkStarlightProject } = await import(projectUrl) as {
  buildStarlightProject: (project: string, output: string) => Promise<void>;
  checkStarlightProject: (project: string, output: string) => Promise<void>;
};
const { buildVerifiedStarlight, checkVerifiedStarlight } = await import(verifiedUrl) as {
  buildVerifiedStarlight: (input: Parameters<Build>[0] | (() => Promise<Parameters<Build>[0]>), project: string, output: string) => Promise<void>;
  checkVerifiedStarlight: (input: Parameters<Build>[0] | (() => Promise<Parameters<Build>[0]>), project: string, output: string) => Promise<void>;
};

test('builds a sanitized site with real Markdown content and rejects executable source extensions', async () => {
  await mkdir('artifacts/starlight-tests', { recursive: true });
  const root = await mkdtemp(resolve('artifacts/starlight-tests/build-'));
  const input = { title: 'Example', basePath: '/pilot/', images: [{ path: 'assets/logo.png', content: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aXcAAAAASUVORK5CYII=', 'base64') }], logo: 'assets/logo.png', preview: { sourceRevision: 'a'.repeat(40), imageDigest: `sha256:${'b'.repeat(64)}`, workflowUrl: 'https://github.com/bijux/bijux-ui/actions/runs/1', limitations: ['Literal <script> and {7 * 7}'] }, navigation: [{ label: 'Read guide', page: 'guide/index.md#details' }], redirects: [{ from: 'old/index.md', to: 'guide/index.md#details' }], documents: [
    { path: 'index.md', output: 'index.html', content: '---\ntitle: Home\ndescription: Real reading\naudience: mixed\n---\n# Home\n\n[Guide](guide/index.md#details)\n\n<script>globalThis.bad = true</script>\n\n<img src="/pilot/favicon.svg" onerror="globalThis.bad = true">\n\n<a href="javascript:alert(1)">unsafe</a>\n\n{{ 7 * 7 }}\n' },
    { path: 'guide/index.md', output: 'guide/index.html', content: '---\ntitle: Guide\n---\n# Guide\n\n## Details\n\nA readable page.\n' },
  ] };
  await buildStarlight(input, resolve(root, 'staging'), resolve(root, 'site'));
  const html = await readFile(resolve(root, 'site/index.html'), 'utf8');
  const document = parse(html);
  let article: DefaultTreeAdapterTypes.Element | undefined;
  const visit = (node: DefaultTreeAdapterTypes.Node): void => {
    if ('attrs' in node && node.attrs.some((a) => a.name === 'class' && a.value.split(/\s+/).includes('sl-markdown-content'))) article = node;
    if ('childNodes' in node) node.childNodes.forEach(visit);
  };
  visit(document);
  assert.ok(article, 'rendered article exists');
  const content = serializeOuter(article);
  assert.match(content, /readable|Home/);
  assert.match(content, /guide\/#details/);
  assert.match(content, /\{\{ 7 \* 7 \}\}/);
  assert.doesNotMatch(content, /globalThis\.bad|onerror|javascript:alert/);
  assert.match(html, /name="description" content="Real reading"/);
  assert.match(html, /name="robots" content="noindex,nofollow"/);
  assert.match(html, /Bijux UI preview — non-production/);
  assert.ok(html.includes(input.preview.sourceRevision) && html.includes(input.preview.imageDigest));
  assert.match(html, /Literal &lt;script&gt; and (?:&#123;|\{)7 \* 7(?:&#125;|\})/);
  assert.doesNotMatch(html, /Literal <script>|Literal .* and 49/);
  assert.match(await readFile(resolve(root, 'site/404.html'), 'utf8'), /name="robots" content="noindex,nofollow"/);
  assert.doesNotMatch(html, /example\.invalid/);
  assert.match(await readFile(resolve(root, 'site/favicon.svg'), 'utf8'), /<svg/);
  const logo = /<img[^>]*alt="Example"[^>]*src="\/pilot\/(_astro\/logo\.[^"]+\.png)"/.exec(html);
  assert.ok(logo?.[1], 'admitted logo is rendered at the site base path');
  assert.ok((await readFile(resolve(root, 'site', logo[1]))).length > 0);
  assert.match(await readFile(resolve(root, 'site/guide/index.html'), 'utf8'), /id="details"/);
  assert.match(html, /href="\/pilot\/guide\/#details"[^>]*>.*?Read guide/s);
  const redirect = await readFile(resolve(root, 'site/old/index.html'), 'utf8');
  assert.match(redirect, /content="noindex"/);
  assert.match(redirect, /\.\.\/guide\/#details/);
  assert.match(await readFile(resolve(root, 'site/redirect-runtime.js'), 'utf8'), /location\.replace/);
  const unsafe = { ...input, documents: [{ path: 'index.mdx', output: '', content: 'export const value = 1' }] };
  await assert.rejects(buildStarlight(unsafe, resolve(root, 'unsupported'), resolve(root, 'rejected')), /unsupported Starlight document path/);
  const missing = { ...input, navigation: [{ label: 'Missing', page: 'missing.md' }] };
  await assert.rejects(buildStarlight(missing, resolve(root, 'missing-nav'), resolve(root, 'missing-site')), /navigation page is missing/);
  const anchor = { ...input, navigation: [{ label: 'Detail', page: 'guide/index.md#missing' }] };
  await assert.rejects(buildStarlight(anchor, resolve(root, 'anchored-nav'), resolve(root, 'anchored-site')), /navigation heading is missing/);
  const missingLogo = { ...input, logo: 'assets/missing.png' };
  await assert.rejects(buildStarlight(missingLogo, resolve(root, 'missing-logo'), resolve(root, 'missing-logo-site')), /logo is not an admitted image/);
  const untrustedWorkflow = { ...input, preview: { ...input.preview, workflowUrl: 'https://example.invalid/run' } };
  await assert.rejects(buildStarlight(untrustedWorkflow, resolve(root, 'untrusted-workflow'), resolve(root, 'untrusted-workflow-site')), /invalid preview workflow URL/);
});

test('refuses preview pages that are indexable or advertise discovery policy', async () => {
  await mkdir('artifacts/starlight-tests', { recursive: true });
  const root = await mkdtemp(resolve('artifacts/starlight-tests/discovery-'));
  const html = resolve(root, 'index.html');
  await writeFile(html, '<html><head><meta name="robots" content="noindex,nofollow"></head><body>Preview</body></html>');
  await validatePreviewDiscovery(root);
  await writeFile(html, '<html><head></head><body>Preview</body></html>');
  await assert.rejects(validatePreviewDiscovery(root), /lacks noindex/);
  await writeFile(html, '<html><head><meta name="robots" content="noindex"><link rel="sitemap" href="sitemap.xml"></head></html>');
  await assert.rejects(validatePreviewDiscovery(root), /advertises a sitemap/);
  await writeFile(html, '<html><head><meta name="robots" content="noindex"></head></html>');
  await writeFile(resolve(root, 'sitemap-index.xml'), '<sitemapindex/>');
  await assert.rejects(validatePreviewDiscovery(root), /discovery policy/);
});

test('rejects external, missing and active resources in generated HTML', async () => {
  await mkdir('artifacts/starlight-tests', { recursive: true });
  const root = await mkdtemp(resolve('artifacts/starlight-tests/resources-'));
  await writeFile(resolve(root, 'logo.png'), 'fixture');
  await writeFile(resolve(root, 'index.html'), '<img src="/pilot/logo.png"><a href="https://example.org/">External link</a>');
  await validateSiteResources(root, '/pilot/');
  for (const html of [
    '<img src="https://example.org/tracker.png">', '<script src="/outside/script.js"></script>',
    '<img src="/pilot/missing.png">', '<img src="/pilot/logo.png" onerror="bad()">',
    '<iframe src="/pilot/logo.png"></iframe>', '<img srcset="/pilot/logo.png 1x">',
    '<svg><image href="https://example.org/tracker.png"></image></svg>',
    '<svg><use href="https://example.org/icons.svg#icon"></use></svg>',
    '<svg><foreignObject><p>active content</p></foreignObject></svg>',
    '<svg><animate attributeName="href" values="https://example.org/"></animate></svg>',
    '<svg><feImage href="https://example.org/tracker.png"></feImage></svg>',
    '<base href="https://example.org/">', '<form action="https://example.org/"></form>',
    '<link rel="preconnect" href="https://example.org/">', '<link rel="manifest" href="https://example.org/app.json">',
    '<meta http-equiv="refresh" content="0; url=https://example.org/">',
    '<meta name="bijux:redirect" content="https://example.org/"><meta http-equiv="refresh" content="0; url=https://example.org/"><a href="https://example.org/">Continue</a>',
  ]) {
    await writeFile(resolve(root, 'index.html'), html);
    await assert.rejects(validateSiteResources(root, '/pilot/'));
  }
  await writeFile(resolve(root, 'index.html'), '<meta name="bijux:redirect" content="guide/"><meta http-equiv="refresh" content="0; url=guide/"><a href="guide/">Continue</a>');
  await validateSiteResources(root, '/pilot/');
  await writeFile(resolve(root, 'index.html'), '<img src="/pilot/logo.png">');
  await symlink('logo.png', resolve(root, 'linked.png'));
  await assert.rejects(validateSiteResources(root, '/pilot/'), /site contains symlink/);
});

test('checks stylesheet resources including escaped functions and embedded SVG', async () => {
  await mkdir('artifacts/starlight-tests', { recursive: true });
  const root = await mkdtemp(resolve('artifacts/starlight-tests/styles-'));
  await writeFile(resolve(root, 'logo.png'), 'fixture');
  await writeFile(resolve(root, 'index.html'), '<link rel="stylesheet" href="/pilot/site.css"><style>.ok{background:url(logo.png)}</style>');
  const css = resolve(root, 'site.css');
  await writeFile(css, '.ok{background:url("logo.png")} .icon{background:url("data:image/svg+xml,%3Csvg%20xmlns=%22http://www.w3.org/2000/svg%22%3E%3Cpath%20d=%22M0%200L1%201%22/%3E%3C/svg%3E")}');
  await validateSiteResources(root, '/pilot/');
  for (const unsafe of [
    '.x{background:url(https://example.org/tracker)}',
    '.x{background:u\\72l("https://example.org/tracker")}',
    '@\\69mport "https://example.org/theme.css";',
    '.x{background:image-set("https://example.org/tracker" 1x)}',
    '.x{background:url("data:image/svg+xml,%3Csvg%3E%3Cscript%3Ebad()%3C/script%3E%3C/svg%3E")}',
    '.x{background:url(/outside/logo.png)}',
  ]) {
    await writeFile(css, unsafe);
    await assert.rejects(validateSiteResources(root, '/pilot/'));
  }
  await writeFile(css, '.ok{color:red}');
  await writeFile(resolve(root, 'index.html'), '<style>.x{background:url(https://example.org/tracker)}</style>');
  await assert.rejects(validateSiteResources(root, '/pilot/'));
});

test('validates local link routes and fragments without rejecting external navigation', async () => {
  await mkdir('artifacts/starlight-tests', { recursive: true });
  const root = await mkdtemp(resolve('artifacts/starlight-tests/links-'));
  await mkdir(resolve(root, 'guide'));
  await writeFile(resolve(root, 'guide/index.html'), '<h1 id="details">Guide</h1>');
  const index = resolve(root, 'index.html');
  await writeFile(index, '<a href="guide/#details">Guide</a><a href="https://example.org/">External</a><a href="mailto:reader@example.org">Mail</a>');
  await validateSiteLinks(root, '/pilot/');
  for (const html of [
    '<a href="missing/">Missing</a>', '<a href="guide/#missing">Missing heading</a>',
    '<a href="/outside/">Outside</a>', '<a href="javascript:alert(1)">Unsafe</a>',
    '<a href="/pilot/%2e%2e/outside">Traversal</a>', '<a href="guide/#%ff">Invalid fragment</a>',
  ]) {
    await writeFile(index, html);
    await assert.rejects(validateSiteLinks(root, '/pilot/'));
  }
});

test('rejects oversized inputs and ambiguous or forged routes before staging', async () => {
  await mkdir('artifacts/starlight-tests', { recursive: true });
  const root = await mkdtemp(resolve('artifacts/starlight-tests/input-'));
  const home = { path: 'index.md', output: 'index.html', content: '# Home\n' };
  const input = { title: 'Example', basePath: '/pilot/', documents: [home], images: [] };
  const invalid = [
    { value: { ...input, documents: [{ ...home, output: '../outside' }] }, error: /output does not match/ },
    { value: { ...input, documents: [home, { path: 'guide.md', output: 'guide/index.html', content: '# Guide' }, { path: 'guide/index.md', output: 'guide/index.html', content: '# Guide' }] }, error: /duplicate documentation route/ },
    { value: { ...input, documents: [{ ...home, content: 'x'.repeat(1_048_577) }] }, error: /exceeds size/ },
    { value: { ...input, images: [{ path: '.hidden/logo.png', content: Buffer.alloc(8) }] }, error: /unsupported Starlight image path/ },
    { value: { ...input, documents: [{ ...home, path: `${'nested/'.repeat(21)}index.md` }] }, error: /unsupported Starlight document path/ },
    { value: { ...input, documents: [] }, error: /source must contain index/ },
  ];
  for (const [index, item] of invalid.entries()) {
    const stage = resolve(root, `stage-${index}`);
    await assert.rejects(buildStarlight(item.value, stage, resolve(root, `site-${index}`)), item.error);
    await assert.rejects(readFile(resolve(stage, 'src/content.config.ts')), /ENOENT/);
  }
});

test('rebuilds and verifies source-bound adapter output and refuses stale artifacts', async () => {
  await mkdir('artifacts/starlight-tests', { recursive: true });
  const project = await mkdtemp(resolve('artifacts/starlight-tests/verified-'));
  const input = { title: 'Verified', basePath: '/pilot/', images: [], documents: [{ path: 'index.md', output: 'index.html', content: '# Verified\n' }] };
  await buildVerifiedStarlight(input, project, 'artifacts/site');
  await checkVerifiedStarlight(input, project, 'artifacts/site');
  const html = resolve(project, 'artifacts/site/index.html');
  const original = await readFile(html);
  await appendFile(html, '<p>modified</p>');
  const receiptPath = resolve(project, 'artifacts/site/build.json');
  const originalReceipt = await readFile(receiptPath, 'utf8');
  const forged = JSON.parse(originalReceipt) as { files: { path: string; sha256: string }[] };
  const entry = forged.files.find((item) => item.path === 'index.html');
  assert.ok(entry);
  entry.sha256 = createHash('sha256').update(await readFile(html)).digest('hex');
  await writeFile(receiptPath, `${JSON.stringify(forged)}\n`);
  await assert.rejects(checkVerifiedStarlight(input, project, 'artifacts/site'), /stale or modified/);
  await writeFile(html, original);
  await writeFile(receiptPath, originalReceipt);
  const changed = { ...input, documents: [{ ...input.documents[0]!, content: '# Changed\n' }] };
  await assert.rejects(checkVerifiedStarlight(changed, project, 'artifacts/site'), /stale or modified/);
  const changedIdentity = { ...input, preview: { sourceRevision: 'a'.repeat(40), imageDigest: `sha256:${'b'.repeat(64)}`, workflowUrl: 'https://github.com/bijux/bijux-ui/actions/runs/1', limitations: ['Limited scope'] } };
  await assert.rejects(checkVerifiedStarlight(changedIdentity, project, 'artifacts/site'), /stale or modified/);
  await writeFile(resolve(project, 'artifacts/site/unexpected.txt'), 'unexpected');
  await assert.rejects(checkVerifiedStarlight(input, project, 'artifacts/site'), /stale or modified/);
  await assert.rejects(buildVerifiedStarlight(input, project, 'artifacts/site'), /output already exists/);
  await assert.rejects(checkVerifiedStarlight(input, project, 'artifacts/site'), /stale|failed/);
  const diagram = { ...input, documents: [{ ...input.documents[0]!, content: '# Diagram\n\n```mermaid\ngraph LR\nA --> B\n```\n' }] };
  await assert.rejects(buildVerifiedStarlight(diagram, project, 'artifacts/full-diagram'), /full build cannot admit unqualified Mermaid rendering/);
  const preview = { ...diagram, preview: { sourceRevision: 'a'.repeat(40), imageDigest: `sha256:${'b'.repeat(64)}`, workflowUrl: 'https://github.com/bijux/bijux-ui/actions/runs/1', limitations: ['Limited preview'] } };
  await buildVerifiedStarlight(preview, project, 'artifacts/preview-diagram');
  assert.match(await readFile(resolve(project, 'artifacts/preview-diagram/index.html'), 'utf8'), /1 Mermaid diagram is shown with experimental isolated rendering/);
  const diagramSite = resolve(project, 'artifacts/preview-diagram');
  assert.deepEqual(JSON.parse(await readFile(resolve(diagramSite, 'diagram-sources.json'), 'utf8')), { '': ['graph LR\nA --> B\n'] });
  const broker = await readFile(resolve(diagramSite, 'diagram-broker.js'));
  const integrity = `sha256-${createHash('sha256').update(broker).digest('base64')}`;
  const brokerPage = await readFile(resolve(diagramSite, 'diagram-broker.html'), 'utf8');
  assert.ok(brokerPage.includes(`script-src '${integrity}'`) && brokerPage.includes(`integrity="${integrity}"`));
  const oversized = { ...preview, documents: [{ ...preview.documents[0]!, content: `# Oversized\n\n\`\`\`mermaid\n${'a'.repeat(50_001)}\n\`\`\`\n` }] };
  await assert.rejects(buildVerifiedStarlight(oversized, project, 'artifacts/oversized-diagram'), /diagram source exceeds limits/);
  await checkVerifiedStarlight(preview, project, 'artifacts/preview-diagram');
  let checks = 0;
  const changingPreview = async () => ++checks === 1 ? preview : { ...preview, documents: changed.documents };
  await assert.rejects(checkVerifiedStarlight(changingPreview, project, 'artifacts/preview-diagram'), /inputs changed during verification/);
  let observations = 0;
  const changing = async () => ++observations === 1 ? input : changed;
  await assert.rejects(buildVerifiedStarlight(changing, project, 'artifacts/changing-site'), /inputs changed during build/);
  await assert.rejects(checkVerifiedStarlight(input, project, 'artifacts/changing-site'), /stale|failed/);
});

test('builds and checks admitted source from native project settings', async () => {
  await mkdir('artifacts/starlight-tests', { recursive: true });
  const project = await mkdtemp(resolve('artifacts/starlight-tests/project-'));
  await mkdir(resolve(project, 'docs/ignored'), { recursive: true });
  const configuration = { bijux: { docs: { title: 'Native project', source: 'docs', base_path: '/pilot/', scope: { exclude: ['/ignored/'] } } } };
  await writeFile(resolve(project, 'package.json'), JSON.stringify(configuration));
  await writeFile(resolve(project, 'docs/index.md'), '# Native source\n');
  await writeFile(resolve(project, 'docs/guide.md'), '# Guide\n');
  await writeFile(resolve(project, 'docs/ignored/private.txt'), 'excluded source');
  await buildStarlightProject(project, 'artifacts/site');
  await checkStarlightProject(project, 'artifacts/site');
  const html = await readFile(resolve(project, 'artifacts/site/index.html'), 'utf8');
  assert.match(html, /Native source/);
  assert.match(html, /\/pilot\//);
  assert.doesNotMatch(html, /excluded source/);
  await writeFile(resolve(project, 'docs/index.md'), '# Changed source\n');
  await assert.rejects(checkStarlightProject(project, 'artifacts/site'), /stale or modified/);
  await writeFile(resolve(project, 'docs/index.md'), '# Native source\n');
  await checkStarlightProject(project, 'artifacts/site');
  const identified = { bijux: { docs: { ...configuration.bijux.docs, identity: { site_url: 'https://example.org/pilot/', description: 'Research documentation', author: 'Bijux', repository_url: 'https://github.com/bijux/example', repository_name: 'Source repository', edit_path: 'edit/main/docs/' } } } };
  await writeFile(resolve(project, 'package.json'), JSON.stringify(identified));
  await assert.rejects(checkStarlightProject(project, 'artifacts/site'), /stale or modified/);
  await buildStarlightProject(project, 'artifacts/identified');
  await checkStarlightProject(project, 'artifacts/identified');
  const identifiedHtml = await readFile(resolve(project, 'artifacts/identified/index.html'), 'utf8');
  assert.match(identifiedHtml, /name="description" content="Research documentation"/);
  assert.match(identifiedHtml, /name="author" content="Bijux"/);
  assert.match(identifiedHtml, /rel="canonical" href="https:\/\/example\.org\/pilot\/"/);
  assert.doesNotMatch(identifiedHtml, /rel="sitemap"/);
  await assert.rejects(readFile(resolve(project, 'artifacts/identified/sitemap-index.xml')), /ENOENT/);
  assert.match(await readFile(resolve(project, 'artifacts/identified/guide/index.html'), 'utf8'), /rel="canonical" href="https:\/\/example\.org\/pilot\/guide\/"/);
  assert.match(identifiedHtml, /href="https:\/\/github\.com\/bijux\/example\/edit\/main\/docs\/index\.md"/);
  assert.match(identifiedHtml, /href="https:\/\/github\.com\/bijux\/example"/);
  const legacy = 'site_name: Native project\ndocs_dir: docs\nexclude_docs: /ignored/\n';
  await writeFile(resolve(project, 'mkdocs.yml'), legacy);
  const legacyHash = createHash('sha256').update(legacy).digest('hex');
  const mapped = { bijux: { docs: { ...identified.bijux.docs, legacy: { mode: 'native', sources: [{ path: 'mkdocs.yml', sha256: legacyHash }] } } } };
  await writeFile(resolve(project, 'package.json'), JSON.stringify(mapped));
  await buildStarlightProject(project, 'artifacts/mapped');
  await checkStarlightProject(project, 'artifacts/mapped');
  await appendFile(resolve(project, 'mkdocs.yml'), '# changed\n');
  await assert.rejects(checkStarlightProject(project, 'artifacts/mapped'), /source identities are stale/);
  await writeFile(resolve(project, 'package.json'), JSON.stringify(configuration));
  await assert.rejects(buildStarlightProject(project, 'artifacts/site'), /output already exists/);
  await assert.rejects(checkStarlightProject(project, 'artifacts/site'), /stale|failed/);
});
