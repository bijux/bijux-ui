import { interfaceLanguage } from '../configuration/language.js';
import mermaid from 'mermaid';
import DOMPurify from 'dompurify';
import { DIAGRAM_LIMITS, isAdmittedDiagram } from '../rendering/diagram-syntax.js';
import { restoreLabelSpacing } from './label-spacing.js';
import { prepareDiagramLabels, restoreDiagramLabels } from './diagram-placeholders.js';

mermaid.initialize({
  startOnLoad: false,
  securityLevel: 'strict',
  maxTextSize: DIAGRAM_LIMITS.maxTextSize,
  maxEdges: DIAGRAM_LIMITS.maxEdges,
  suppressErrorRendering: true,
  htmlLabels: false,
});

const blocks = document.querySelectorAll('pre > code.language-mermaid');
for (const [index, block] of [...blocks].entries()) {
  const source = block.textContent ?? '';
  const pre = block.parentElement;
  if (!pre) continue;
  if (index >= 20 || !isAdmittedDiagram(source)) {
    pre.dataset.bijuxDiagramStatus = 'rejected';
    const message = document.createElement('p');
    message.lang = interfaceLanguage;
    message.textContent = 'Diagram is unsupported or exceeds the page limit. Its source follows.';
    pre.before(message);
    continue;
  }
  try {
    const result = await mermaid.render(`bijux-diagram-${index}`, prepareDiagramLabels(source));
    const clean = DOMPurify.sanitize(result.svg, {
      USE_PROFILES: { svg: true, svgFilters: true },
      FORBID_TAGS: ['foreignObject', 'image', 'use', 'script'],
    });
    const template = document.createElement('template');
    template.innerHTML = clean;
    const svg = template.content.querySelector('svg');
    if (!svg) throw new Error('diagram output is empty');
    restoreDiagramLabels(svg, source);
    restoreLabelSpacing(svg, source);
    const figure = document.createElement('figure');
    const heading = source.trimStart().split(/\r?\n/, 1)[0] ?? '';
    const kind = heading === 'sequenceDiagram' ? 'Sequence' : heading === 'stateDiagram-v2' ? 'State' : 'Flowchart';
    let sourceId = pre.id;
    if (!sourceId) {
      sourceId = `bijux-diagram-source-${index}`;
      while (document.getElementById(sourceId)) sourceId += '-source';
      pre.id = sourceId;
    }
    figure.setAttribute('aria-label', `${kind} diagram`);
    figure.setAttribute('aria-describedby', sourceId);
    figure.className = 'diagram-preview';
    figure.append(svg);
    pre.before(figure);
    pre.dataset.bijuxDiagramStatus = 'rendered';
  } catch {
    pre.dataset.bijuxDiagramStatus = 'error';
    const message = document.createElement('p');
    message.lang = interfaceLanguage;
    message.textContent = 'Diagram could not be rendered. Its source follows.';
    pre.before(message);
  }
}
