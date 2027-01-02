"""Build an internal MkDocs wheel from the UI-owned renderer and resources."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import subprocess
import tempfile
from zipfile import ZipFile

V1 = Path(__file__).resolve().parents[2]


def source_identity(revision: str | None) -> dict:
    """Record a revision only when every package input matches that checkout."""
    identity = {'repository': 'https://github.com/bijux/bijux-ui', 'revision': None}
    if revision is None:
        return identity
    if not re.fullmatch(r'[a-f0-9]{40}', revision):
        raise ValueError('source revision must be a full lowercase Git commit')
    root = V1.parent
    paths = ['v1/shared/bijux-docs', 'v1/LICENSE', 'v1/distribution/runtime-profile.json',
             'v1/tooling/distribution/package.py']
    environment = {key: value for key, value in os.environ.items() if not key.startswith('GIT_')}
    environment.update(GIT_CONFIG_NOSYSTEM='1', GIT_CONFIG_GLOBAL=os.devnull,
                       GIT_NO_REPLACE_OBJECTS='1', GIT_OPTIONAL_LOCKS='0')

    def git(*arguments: str) -> bytes:
        run = subprocess.run(['git', '-c', 'core.fsmonitor=false', '-C', str(root), *arguments],
                             env=environment, capture_output=True, timeout=30, check=False)
        if run.returncode:
            raise ValueError('source checkout does not match the selected revision')
        return run.stdout

    if git('rev-parse', 'HEAD').decode().strip() != revision:
        raise ValueError('source checkout does not match the selected revision')
    git('diff', '--quiet', revision, '--', *paths)
    tracked = set(git('ls-files', '-z', '--', 'v1/shared/bijux-docs').decode().split('\0')) - {''}
    shared = root / 'v1/shared/bijux-docs'
    actual = {path.relative_to(root).as_posix() for path in shared.rglob('*')
              if path.is_file() and '__pycache__' not in path.parts and path.suffix != '.pyc'}
    if not tracked or tracked != actual:
        raise ValueError('renderer package inputs contain untracked or missing files')
    for path in paths[1:]:
        git('cat-file', '-e', f'{revision}:{path}')
    identity['revision'] = revision
    return identity


def verify_wheel(path: Path, expected: dict[str, str]) -> None:
    """Require exactly the staged resource bytes in an ordinary wheel archive."""
    with ZipFile(path) as archive:
        names = archive.namelist()
        if len(names) != len(set(names)):
            raise ValueError('package archive has duplicate entries')
        for name in names:
            parts = PurePosixPath(name).parts
            canonical = name.removesuffix('/')
            if (not canonical or name.startswith('/') or PurePosixPath(canonical).as_posix() != canonical
                    or any(part in ('', '.', '..') for part in parts)):
                raise ValueError('package archive contains an unsafe entry')
            if not (name.startswith('bijux_mkdocs/') or name.startswith('bijux_mkdocs-0.1.0.dist-info/')):
                raise ValueError('package archive contains an unexpected namespace')
        observed = {name.removeprefix('bijux_mkdocs/'): hashlib.sha256(archive.read(name)).hexdigest()
                    for name in names if name.startswith('bijux_mkdocs/') and not name.endswith('/')}
        if observed != expected:
            raise ValueError('package resources differ from the staged source')


def verify_install(wheel: Path, installed: Path) -> int:
    """Compare installed package resources with the built wheel, excluding bytecode caches."""
    if any(path.is_symlink() for path in (installed, *installed.parents)) or not installed.is_dir():
        raise ValueError('installed package root is unavailable or linked')
    with ZipFile(wheel) as archive:
        names = archive.namelist()
        if len(names) != len(set(names)):
            raise ValueError('package archive has duplicate entries')
        expected = {name.removeprefix('bijux_mkdocs/'): hashlib.sha256(archive.read(name)).hexdigest()
                    for name in names if name.startswith('bijux_mkdocs/') and not name.endswith('/')}
    if not expected:
        raise ValueError('wheel has no renderer resources')
    observed = {}
    for path in sorted(installed.rglob('*')):
        relative = path.relative_to(installed)
        if path.is_symlink():
            raise ValueError('installed resources cannot be symbolic links')
        if '__pycache__' in relative.parts or path.suffix == '.pyc':
            continue
        if path.is_file():
            observed[relative.as_posix()] = hashlib.sha256(path.read_bytes()).hexdigest()
    if observed != expected:
        raise ValueError('installed renderer resources differ from the wheel')
    return len(observed)


def build(output: Path, revision: str | None = None) -> Path:
    if any(path.is_symlink() for path in (output, *output.parents)):
        raise ValueError('package output cannot traverse symbolic links')
    output = output.resolve()
    if not output.is_dir() or any(output.iterdir()):
        raise ValueError('package output must be an existing empty directory')
    identity = source_identity(revision)
    shared = V1 / 'shared/bijux-docs'
    if any(path.is_symlink() for path in shared.rglob('*')):
        raise ValueError('package resources must not contain symbolic links')
    def inventory(root: Path) -> dict[str, str]:
        return {path.relative_to(root).as_posix(): hashlib.sha256(path.read_bytes()).hexdigest()
                for path in sorted(root.rglob('*')) if path.is_file()
                and '__pycache__' not in path.parts and path.suffix != '.pyc'}
    source_inventory = inventory(shared)
    lock = shared / 'security/runtime/requirements.lock'
    requirements = []
    for line in lock.read_text().splitlines():
        match = re.match(r'^([A-Za-z0-9_.-]+==[A-Za-z0-9_.+!-]+)(?:\s|$)', line)
        if match:
            requirements.append(match.group(1))
    if not requirements or len(requirements) != len(set(requirements)):
        raise ValueError('runtime dependency lock is incomplete or duplicated')
    with tempfile.TemporaryDirectory(prefix='mkdocs-package-', dir=output.parent) as directory:
        stage = Path(directory)
        package = stage / 'src/bijux_mkdocs'
        package.mkdir(parents=True)
        for directory in ('assets', 'config', 'partials', 'scripts', 'styles', 'tooling/material'):
            shutil.copytree(shared / directory, package / directory,
                            ignore=shutil.ignore_patterns('__pycache__', '*.pyc'))
        for name in ('consumer.py', 'tooling/configuration/shell_resources.py',
                     'tooling/verification/artifact_receipt.py'):
            destination = package / name
            destination.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(shared / name, destination)
        # The wheel needs a package marker; the image bundle must not shadow MkDocs.
        (package / '__init__.py').write_text('\"\"\"Bijux MkDocs consumer runtime.\"\"\"\n')
        metadata = package / '_distribution'
        metadata.mkdir()
        shutil.copyfile(V1 / 'LICENSE', metadata / 'LICENSE')
        shutil.copyfile(V1 / 'distribution/runtime-profile.json', metadata / 'profile.json')
        (metadata / 'source.json').write_text(json.dumps(identity) + '\n')
        (stage / 'MANIFEST.in').write_text('recursive-include src/bijux_mkdocs *\n')
        (stage / 'pyproject.toml').write_text('''[build-system]
requires = ["setuptools==84.1.0", "wheel==0.47.0"]
build-backend = "setuptools.build_meta"

[project]
name = "bijux-mkdocs"
version = "0.1.0"
requires-python = ">=3.11"
dependencies = ''' + json.dumps(requirements) + '''

[project.scripts]
bijux-mkdocs = "bijux_mkdocs.consumer:main"

[tool.setuptools]
package-dir = {"" = "src"}
packages = ["bijux_mkdocs"]
include-package-data = true
''')
        expected = inventory(package)
        subprocess.run(['uv', 'build', '--wheel', '--out-dir', str(output), str(stage)], check=True)
        wheels = list(output.glob('bijux_mkdocs-*.whl'))
        if len(wheels) != 1:
            raise ValueError('package build did not produce exactly one wheel')
        verify_wheel(wheels[0], expected)
        if inventory(shared) != source_inventory:
            raise ValueError('renderer source changed during package build')
        if source_identity(revision) != identity:
            raise ValueError('renderer revision changed during package build')
    return wheels[0]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--revision', help='full commit SHA for a clean source checkout')
    args = parser.parse_args()
    print(build(args.output, args.revision))


if __name__ == '__main__':
    main()
