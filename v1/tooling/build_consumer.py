#!/usr/bin/env python3
"""Compatibility entrypoint for the UI-owned MkDocs consumer renderer."""
from pathlib import Path

_interface = Path(__file__).resolve()
_source_bundle = _interface.parent.parent / 'shared/bijux-docs'
_BIJUX_BUNDLE = _source_bundle if _source_bundle.is_dir() else Path('/opt/bijux-ui/mkdocs')
_consumer = _BIJUX_BUNDLE / 'consumer.py'
exec(compile(_consumer.read_bytes(), str(_consumer), 'exec'), globals())
