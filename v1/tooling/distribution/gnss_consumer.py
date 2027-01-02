"""Compare a staged image and source wheel on a migrated GNSS validation fixture."""
from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path, PurePosixPath
import subprocess

from . import contracts
from .admission import REVISION, native_attempt, require


def require_full_history(source: Path, env: dict[str, str] | None = None) -> None:
    result = subprocess.run(['git', '-C', str(source), 'rev-parse', '--is-shallow-repository'],
                            env=env, capture_output=True, text=True, timeout=30, check=False)
    require(result.returncode == 0 and result.stdout.strip() == 'false', 'GNSS history is incomplete')


def prepare(source: Path) -> list[str]:
    """Remove only byte-matching managed projections from an owned fixture."""
    projection = json.loads((source / '.bijux/docs-projection.json').read_text())
    files = projection.get('files')
    require(isinstance(files, dict), 'GNSS projection inventory is unavailable')
    selected: list[tuple[str, Path]] = []
    for name, entry in files.items():
        if not isinstance(name, str) or not name.startswith(('docs/overrides/', 'docs/assets/')):
            continue
        relative = PurePosixPath(name)
        require(relative.as_posix() == name and not relative.is_absolute()
                and all(part not in ('', '.', '..') for part in relative.parts), 'GNSS projection path is invalid')
        path = source.joinpath(*relative.parts)
        require(not any(parent.is_symlink() for parent in (path, *path.parents) if parent != source.parent)
                and path.is_file() and isinstance(entry, dict) and isinstance(entry.get('sha256'), str)
                and hashlib.sha256(path.read_bytes()).hexdigest() == entry['sha256'],
                'GNSS managed projection differs: ' + name)
        selected.append((name, path))
    require(bool(selected), 'GNSS managed projections are unavailable')
    for _, path in selected:
        path.unlink()
    extension = source / 'docs/overrides/partials/site-head.html'
    if not extension.exists():
        extension.parent.mkdir(parents=True, exist_ok=True)
        extension.write_text('<!-- Site extension point. -->\n')
    return [name for name, _ in selected]


def qualify(source: Path, wheel: Path, image: str, destination: Path, revision: str) -> dict:
    root = contracts.ROOT.parent
    for path in (source, wheel, destination):
        require(path.absolute().is_relative_to(root / 'artifacts')
                and not any(part.is_symlink() for part in (path, *path.parents)), 'qualification paths must be owned')
    require(bool(REVISION.fullmatch(revision)) and image.startswith(contracts.IMAGE + '@')
            and bool(contracts.DIGEST.fullmatch(image.removeprefix(contracts.IMAGE + '@'))), 'qualification identity is invalid')
    require(source.is_dir() and wheel.is_dir() and not destination.exists(), 'qualification inputs or destination are invalid')
    require(all(left != right and left not in right.parents for index, left in enumerate((source, wheel, destination))
                for other, right in enumerate((source, wheel, destination)) if index != other),
            'qualification inputs and output must be disjoint')
    status = subprocess.run(['git', '-C', str(source), 'status', '--porcelain=v1', '--untracked-files=all'],
                            capture_output=True, text=True, check=True, timeout=30)
    require(not status.stdout and (source / '.git').is_dir(), 'GNSS qualification checkout is not clean')
    require_full_history(source)
    consumer_revision = subprocess.run(['git', '-C', str(source), 'rev-parse', 'HEAD'],
                                       capture_output=True, text=True, check=True, timeout=30).stdout.strip()
    require(bool(REVISION.fullmatch(consumer_revision)), 'GNSS source identity is invalid')
    removed = prepare(source)
    destination.mkdir(parents=True, exist_ok=False)
    for name in ('source-output', 'image-output', 'source-scratch', 'image-scratch'):
        (destination / name).mkdir(mode=0o777)
        (destination / name).chmod(0o777)

    def render(name: str, source_wheel: bool) -> dict:
        command = ['docker', 'run', '--rm', '--platform', 'linux/amd64', '--network', 'none', '--read-only',
                   '--tmpfs', '/tmp:rw,noexec,nosuid,nodev', '-v', f'{source}:/workspace:ro',
                   '-v', f'{destination / (name + "-output")}:/output',
                   '-v', f'{destination / (name + "-scratch")}:/scratch']
        if source_wheel:
            command += ['-v', f'{wheel}:/wheel:ro', '-e', 'PYTHONPATH=/wheel', '--entrypoint', 'python',
                        image, '-m', 'bijux_mkdocs.consumer']
        else:
            command += ['--entrypoint', 'python', image, '/opt/bijux-ui/build_consumer.py']
        command += ['--input', '/workspace', '--output', '/output/site', '--scratch', '/scratch']
        result = subprocess.run(command, capture_output=True, timeout=240, check=False)
        (destination / (name + '.log')).write_bytes(result.stderr)
        if result.returncode:
            raise ValueError(name + ' GNSS build failed: ' + result.stderr[-4000:].decode('utf-8', errors='replace'))
        require(len(result.stdout) <= 16 * 1024 * 1024, name + ' GNSS receipt is too large')
        receipt = json.loads(result.stdout)
        require(receipt.get('source', {}).get('revision') == revision and isinstance(receipt.get('output'), dict),
                name + ' GNSS build used another UI source')
        (destination / (name + '-receipt.json')).write_bytes(result.stdout)
        return receipt

    source_receipt = render('source', True)
    image_receipt = render('image', False)
    require(source_receipt['input'] == image_receipt['input'] and source_receipt['git_history'] == image_receipt['git_history']
            and source_receipt['output'] == image_receipt['output'], 'source and image GNSS outputs differ')
    for name in ('index.html', 'search/search_index.json', 'sitemap.xml',
                 'bijux-gnss-nav/quality/invariants/index.html', 'bijux-gnss-core/interfaces/artifact-contracts/index.html'):
        require(name in image_receipt['output'], 'GNSS output is missing: ' + name)
    run, attempt = native_attempt()
    manifest = json.dumps(image_receipt['output'], sort_keys=True, separators=(',', ':')).encode()
    return {'schema': 1, 'line': 'mkdocs', 'validation': 'passed', 'source': revision, 'image': image,
            'run': run, 'attempt': attempt, 'consumer_revision': consumer_revision, 'removed_projections': removed,
            'output_files': len(image_receipt['output']), 'manifest_sha256': hashlib.sha256(manifest).hexdigest()}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source', required=True, type=Path)
    parser.add_argument('--wheel', required=True, type=Path, help='installed wheel target directory')
    parser.add_argument('--image', required=True)
    parser.add_argument('--destination', required=True, type=Path)
    parser.add_argument('--revision', required=True)
    args = parser.parse_args()
    result = qualify(args.source.absolute(), args.wheel.absolute(), args.image, args.destination.absolute(), args.revision)
    (args.destination / 'qualification.json').write_text(json.dumps(result, sort_keys=True) + '\n')
    print(json.dumps(result, sort_keys=True))


if __name__ == '__main__':
    main()
