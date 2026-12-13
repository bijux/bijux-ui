const destination = document.querySelector('meta[name="bijux:redirect"]')?.getAttribute('content');
if (destination) {
  try {
    const target = new URL(destination, window.location.href);
    if (target.origin === window.location.origin) {
      const highlight = new URLSearchParams(window.location.search).get('h');
      if (highlight && highlight.length <= 4096) target.searchParams.set('h', highlight);
      if (!target.hash) target.hash = window.location.hash;
      window.location.replace(target.href);
    }
  } catch { /* The static refresh and fallback link remain available. */ }
}
