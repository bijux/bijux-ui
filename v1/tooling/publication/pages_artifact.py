"""Bind a verified documentation tree to the Pages upload archive."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import sys
import tarfile

# This adapter belongs to the workflow revision, independent of the consumer UI pin.
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'shared/bijux-docs/tooling/verification'))
from artifact_receipt import manifest  # noqa: E402


def digest(stream) -> str:
    value = hashlib.sha256()
    for block in iter(lambda: stream.read(1024 * 1024), b''):
        value.update(block)
    return value.hexdigest()


def tree(site: Path, configuration: str, origin: dict[str, object]) -> dict:
    if any(p.is_symlink() for p in (site, *site.parents)) or not site.is_dir():
        raise ValueError('site directory is missing or traverses a symbolic link')
    files = {}
    for path in sorted(site.rglob('*')):
        name = path.relative_to(site).as_posix()
        if path.is_symlink() or any(part in ('.git', '.github') for part in path.relative_to(site).parts):
            raise ValueError('site contains a link or a Pages-excluded path: ' + name)
        if path.is_file():
            with path.open('rb') as stream:
                files[name] = digest(stream)
        elif not path.is_dir():
            raise ValueError('site contains an unsupported file: ' + name)
    if 'index.html' not in files:
        raise ValueError('site has no root index.html')
    return manifest(files, configuration, origin)


def archive(archive_path: Path, expected: dict) -> None:
    if archive_path.is_symlink() or not archive_path.is_file():
        raise ValueError('Pages upload archive is missing or linked')
    files = {}
    with tarfile.open(archive_path, mode='r:') as tar:
        for member in tar:
            if member.name in ('.', './') and member.isdir():
                continue
            name = member.name.removeprefix('./').removesuffix('/')
            if (not name or name.startswith('/') or PurePosixPath(name).as_posix() != name
                    or any(part in ('', '.', '..', '.git', '.github') for part in name.split('/'))):
                raise ValueError('Pages archive contains an unsafe path')
            if member.isdir():
                continue
            if not member.isfile() or name in files:
                raise ValueError('Pages archive contains an unsupported or duplicate file: ' + name)
            stream = tar.extractfile(member)
            if stream is None:
                raise ValueError('Pages archive file is unavailable: ' + name)
            with stream:
                files[name] = digest(stream)
    if files != expected.get('files'):
        raise ValueError('Pages archive differs from the verified site')


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('command', choices=('capture', 'compare', 'archive'))
    parser.add_argument('--site', type=Path)
    parser.add_argument('--receipt', type=Path, required=True)
    parser.add_argument('--archive', type=Path)
    parser.add_argument('--configuration', default='')
    parser.add_argument('--origin', default='')
    parser.add_argument('--origin-env', action='store_true')
    args = parser.parse_args()
    origin = ({'repository': os.environ['GITHUB_REPOSITORY'], 'commit': os.environ['GITHUB_SHA'],
               'ui_revision': os.environ['BIJUX_UI_REF'], 'site_url': os.environ['DOCS_BUILD_SITE_URL']}
              if args.origin_env else json.loads(args.origin) if args.origin else {})
    if args.command == 'capture':
        if args.site is None or args.receipt.exists():
            raise ValueError('capture requires a site and a new receipt')
        args.receipt.parent.mkdir(parents=True, exist_ok=True)
        args.receipt.write_text(json.dumps(tree(args.site, args.configuration, origin), sort_keys=True) + '\n')
    else:
        expected = json.loads(args.receipt.read_text())
        if not isinstance(expected, dict) or expected.get('schema') != 1:
            raise ValueError('unsupported Pages artifact receipt')
        if args.command == 'compare':
            if args.site is None or tree(args.site, args.configuration, origin) != expected:
                raise ValueError('site changed during verification')
        elif args.archive is None:
            raise ValueError('Pages upload archive is unavailable')
        else:
            archive(args.archive, expected)


if __name__ == '__main__':
    main()
