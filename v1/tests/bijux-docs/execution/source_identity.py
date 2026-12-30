"""Bind browser evidence to the actual checkout and its tracked inputs."""
from __future__ import annotations

import hashlib
import json
from pathlib import Path
import subprocess


def current(v1: Path | None = None) -> dict:
    source = (v1 or Path(__file__).resolve().parents[3]).resolve()
    def git(*args: str) -> bytes:
        return subprocess.check_output(['git', *args], cwd=source)

    repository = Path(git('rev-parse', '--show-toplevel').decode().strip()).resolve()
    if source != repository / 'v1':
        raise ValueError('MkDocs source must belong to the actual UI repository root')
    head = git('rev-parse', 'HEAD').decode().strip()
    names = subprocess.check_output(['git', 'ls-files', '--cached', '--others', '--exclude-standard', '-z'],
                                    cwd=repository).decode().split('\0')
    files = {name: hashlib.sha256((repository / name).read_bytes()).hexdigest()
             for name in sorted(set(filter(None, names)))}
    encoded = json.dumps(files, separators=(',', ':'), ensure_ascii=False).encode()
    return {'head': head, 'tree_sha256': hashlib.sha256(encoded).hexdigest(), 'files': files}


if __name__ == '__main__':
    print(json.dumps(current(), separators=(',', ':'), ensure_ascii=False))
