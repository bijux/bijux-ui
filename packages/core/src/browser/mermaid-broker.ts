import mermaid from 'mermaid';
import DOMPurify from 'dompurify';

let running = false;
window.addEventListener('message', async (event: MessageEvent<unknown>) => {
  if (event.source !== window.parent || typeof event.data !== 'object' || event.data === null || running) return;
  const request = event.data as Record<string, unknown>;
  if (typeof request.id !== 'string' || !/^[a-f0-9-]{36}$/.test(request.id)
      || typeof request.source !== 'string' || request.source.length > 50_000) return;
  running = true;
  try {
    mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', maxTextSize: 50_000, maxEdges: 500, suppressErrorRendering: true, htmlLabels: false });
    const result = await mermaid.render('bijux-diagram', request.source);
    const svg = DOMPurify.sanitize(result.svg, { USE_PROFILES: { svg: true, svgFilters: true }, FORBID_TAGS: ['foreignObject', 'image', 'use', 'script', 'a'] });
    if (svg.length > 5_242_880 || !new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement.matches('svg')) throw new Error('diagram output is invalid or exceeds limits');
    window.parent.postMessage({ id: request.id, status: 'rendered', svg }, '*');
  } catch { window.parent.postMessage({ id: request.id, status: 'failed' }, '*'); }
  finally { running = false; }
});
