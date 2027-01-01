"""Map UI-owned shell resources to their destination-relative paths."""
from pathlib import PurePosixPath


def destination(source: str) -> str:
    path = PurePosixPath(source)
    if (not source or source.startswith('/') or path.as_posix() != source
            or any(part in ('', '.', '..') for part in source.split('/'))):
        raise ValueError('Shell resource path must be canonical and relative')
    if source.startswith('partials/') and source.endswith('.html'):
        name = source.removeprefix('partials/')
        return 'overrides/main.html' if name == 'main.html' else 'overrides/partials/' + name
    if source.startswith('assets/') and len(path.parts) > 1:
        return source
    if source.startswith('styles/') and path.suffix == '.css' and len(path.parts) == 2:
        return 'assets/styles/' + path.name
    if source.startswith('scripts/') and path.suffix == '.js' and len(path.parts) == 2:
        aliases = {'nav-sync.js': 'navigation-sync.js', 'mermaid-init.js': 'mermaid-init.js',
                   'external-links.js': 'external-links.js'}
        if path.name in aliases:
            return 'assets/javascripts/' + aliases[path.name]
        return 'assets/javascripts/shell/' + path.name
    raise ValueError('Unmanaged shell resource: ' + source)
