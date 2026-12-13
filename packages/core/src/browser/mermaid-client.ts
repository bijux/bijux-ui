const blocks = [...document.querySelectorAll<HTMLPreElement>('pre[data-language="mermaid"]')];
const base = document.querySelector('meta[name="bijux:base-path"]')?.getAttribute('content');
const displayPolicy = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; font-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";

async function run(): Promise<void> {
  if (!blocks.length) return;
  if (!base || !/^\/(?:[A-Za-z0-9._~-]+\/)*$/.test(base) || !location.pathname.startsWith(base)) throw new Error('diagram base path is invalid');
  const response = await fetch(new URL(`${base}diagram-sources.json`, location.origin), { credentials: 'omit', redirect: 'error', cache: 'no-store' });
  if (!response.ok) throw new Error('diagram sources are unavailable');
  if (!response.body) throw new Error('diagram sources are unavailable');
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let size = 0;
  let text = '';
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) break;
    size += chunk.value.byteLength;
    if (size > 21_000_000) { await reader.cancel(); throw new Error('diagram sources exceed the limit'); }
    text += decoder.decode(chunk.value, { stream: true });
  }
  text += decoder.decode();
  const data: unknown = JSON.parse(text);
  if (typeof data !== 'object' || data === null || Array.isArray(data)) throw new Error('diagram sources are invalid');
  const relative = location.pathname.slice(base.length).replace(/index\.html$/, '');
  const route = relative && !relative.endsWith('/') ? `${relative}/` : relative;
  const sources: unknown = (data as Record<string, unknown>)[route];
  if (!Array.isArray(sources) || sources.length !== blocks.length || sources.length > 20
      || sources.some((item) => typeof item !== 'string' || item.length > 50_000)) throw new Error('diagram sources do not match the page');
  let broker: HTMLIFrameElement | undefined;
  async function worker(): Promise<HTMLIFrameElement> {
    if (broker) return broker;
    const frame = document.createElement('iframe');
    frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:1024px;height:768px;visibility:hidden;pointer-events:none';
    frame.setAttribute('aria-hidden', 'true');
    frame.tabIndex = -1;
    frame.title = 'Isolated diagram renderer';
    frame.sandbox.add('allow-scripts');
    frame.referrerPolicy = 'no-referrer';
    frame.src = `${base}diagram-broker.html`;
    const loaded = new Promise<void>((done, fail) => {
      const timeout = window.setTimeout(() => fail(new Error('diagram renderer timed out')), 15_000);
      frame.addEventListener('load', () => { clearTimeout(timeout); done(); }, { once: true });
      frame.addEventListener('error', () => { clearTimeout(timeout); fail(new Error('diagram renderer unavailable')); }, { once: true });
    });
    document.body.append(frame);
    try { await loaded; broker = frame; return frame; } catch (error) { frame.remove(); throw error; }
  }
  async function render(source: string): Promise<string> {
    const frame = await worker();
    const id = crypto.randomUUID();
    return await new Promise<string>((done, fail) => {
      const timer = window.setTimeout(() => { window.removeEventListener('message', receive); frame.remove(); broker = undefined; fail(new Error('diagram rendering timed out')); }, 15_000);
      function receive(event: MessageEvent<unknown>): void {
        if (event.source !== frame.contentWindow || typeof event.data !== 'object' || event.data === null) return;
        const value = event.data as Record<string, unknown>;
        if (value.id !== id) return;
        clearTimeout(timer);
        window.removeEventListener('message', receive);
        if (value.status !== 'rendered' || typeof value.svg !== 'string' || value.svg.length > 5_242_880) { fail(new Error('diagram rendering failed')); return; }
        done(value.svg);
      }
      window.addEventListener('message', receive);
      frame.contentWindow?.postMessage({ id, source }, '*');
    });
  }
  let queue = Promise.resolve();
  const enqueue = (block: HTMLPreElement, index: number): void => {
    if (block.dataset.bijuxDiagramStatus) return;
    block.dataset.bijuxDiagramStatus = 'pending';
    queue = queue.then(async () => {
      try {
        const svg = await render(sources[index] as string);
        const document = new DOMParser().parseFromString(svg, 'image/svg+xml');
        const root = document.documentElement;
        if (root.localName !== 'svg' || root.namespaceURI !== 'http://www.w3.org/2000/svg') throw new Error('invalid diagram');
        const values = (root.getAttribute('viewBox') ?? '').trim().split(/[\s,]+/).map(Number);
        const width = values[2], height = values[3];
        const display = window.document.createElement('iframe');
        display.title = `Rendered diagram ${index + 1}; source follows`;
        display.setAttribute('sandbox', '');
        display.referrerPolicy = 'no-referrer';
        display.style.width = '100%';
        display.style.height = 'auto';
        display.style.minHeight = '200px';
        display.style.maxHeight = '900px';
        if (values.length === 4 && width !== undefined && height !== undefined && Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0 && width <= 100_000 && height <= 100_000) display.style.aspectRatio = `${width} / ${height}`;
        else display.style.height = '480px';
        display.srcdoc = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${displayPolicy}"><style>body{margin:0}svg{max-width:100%;height:auto;display:block;margin:auto}</style></head><body>${svg}</body></html>`;
        block.before(display);
        block.dataset.bijuxDiagramStatus = 'rendered';
      } catch { block.dataset.bijuxDiagramStatus = 'failed'; }
    });
  };
  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver((entries) => { for (const entry of entries) if (entry.isIntersecting) { const index = blocks.indexOf(entry.target as HTMLPreElement); if (index >= 0) enqueue(blocks[index]!, index); observer.unobserve(entry.target); } }, { rootMargin: '300px' });
    blocks.forEach((block) => observer.observe(block));
  } else blocks.forEach(enqueue);
}
void run().catch(() => { for (const block of blocks) block.dataset.bijuxDiagramStatus = 'failed'; });
