"""Declare UI-owned browser workflow roles shared by producers and readers."""

WORKFLOW = '.github/workflows/mkdocs-browser.yml'
PREFIX = 'mkdocs / '
RENDERER_GROUPS = (
    'renderer', 'passive-reader', 'interactive-reports',
    'interactive-make-dispatch', 'interactive-make-refusal',
    'interactive-make-docs', 'interactive-make-docs-check',
)


def job(name: str) -> str:
    if not isinstance(name, str) or not name or '\n' in name or '\r' in name:
        raise ValueError('A finite UI browser role is required')
    return PREFIX + name
