"""Distinguish UI checkout sources from copied renderer fixtures."""
from __future__ import annotations

from pathlib import Path
import subprocess


def observe(v1: Path, shared: Path) -> dict:
    v1, shared = v1.resolve(), shared.resolve()
    result = {'source_sha': None, 'source_tree_dirty': None,
              'source_identity': 'untracked artifact source; file digests are authoritative'}
    try:
        repository = Path(subprocess.check_output(['git', 'rev-parse', '--show-toplevel'],
                                                   cwd=v1, text=True, stderr=subprocess.DEVNULL).strip()).resolve()
        if v1 != repository / 'v1' or not shared.is_relative_to(v1):
            return result
        source_path = str(shared.relative_to(repository))
        tracked = subprocess.check_output(['git', 'ls-files', '--', source_path], cwd=repository, text=True).strip()
        if not tracked:
            return result
        return {'source_sha': subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=repository, text=True).strip(),
                'source_tree_dirty': bool(subprocess.check_output(['git', 'status', '--porcelain', '--', source_path],
                                                                  cwd=repository, text=True).strip()),
                'source_identity': 'tracked repository source'}
    except (OSError, subprocess.CalledProcessError):
        return result
