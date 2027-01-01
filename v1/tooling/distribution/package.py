"""Build an internal MkDocs wheel from the UI-owned renderer and resources."""
from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path, PurePosixPath
import re
import shutil
import subprocess
import tempfile
from zipfile import ZipFile

V1 = Path(__file__).resolve().parents[2]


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


def build(output: Path) -> Path:
    if any(path.is_symlink() for path in (output, *output.parents)):
        raise ValueError('package output cannot traverse symbolic links')
    output = output.resolve()
    if not output.is_dir() or any(output.iterdir()):
        raise ValueError('package output must be an existing empty directory')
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
        (metadata / 'source.json').write_text(json.dumps({'repository': 'https://github.com/bijux/bijux-ui', 'revision': None}) + '\n')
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
    return wheels[0]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    print(build(args.output))


if __name__ == '__main__':
    main()
