"""Prepare the locked browser runtime under the UI repository artifacts."""
from __future__ import annotations

import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys


def main() -> int:
    root = Path(__file__).resolve().parents[4]
    subprocess.run([sys.executable, '-B', '-m', 'v1.tooling.development', 'setup'], cwd=root, check=True)
    state = json.loads((root / 'artifacts/v1/development/runtime.json').read_text())
    runtime = Path(state['runtime']).resolve()
    if not runtime.is_relative_to(root / 'artifacts/v1/development/runtimes'):
        raise ValueError('Contributor runtime must belong to the current UI checkout')
    target = root / 'artifacts/v1/bijux-docs/node-runtime'
    if any(path.is_symlink() for path in (target, *target.parents)):
        raise ValueError('Browser runtime cannot traverse a symbolic link')
    if target.exists() or target.is_symlink():
        raise ValueError('Preserve the existing browser runtime')
    if not (runtime / 'node').is_dir() or (runtime / 'node').is_symlink():
        raise ValueError('Contributor Node runtime must be an owned directory')
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copytree(runtime / 'node', target, symlinks=True)
    source = root / 'v1/tests/bijux-docs/execution/browser_gate.py'
    spec = importlib.util.spec_from_file_location('ui_browser_runtime_gate', source)
    gate = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(gate)
    gate.prepare_source_view()
    python = str(runtime / 'python/bin/python')
    if 'GITHUB_OUTPUT' in os.environ:
        with open(os.environ['GITHUB_OUTPUT'], 'a', encoding='utf-8') as output:
            print('python=' + python, file=output)
    else:
        print('Browser fixture interpreter:', python)
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
