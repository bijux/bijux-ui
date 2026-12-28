"""Observe complete packaging-library bytes without approving their origin."""
from __future__ import annotations

import email.parser
import hashlib
import importlib.metadata
import io
import json
from pathlib import Path
import re
import stat
import zipfile

TOOLS = {'pip', 'setuptools', 'wheel'}
LIBRARY_ROOTS = {'pip', 'setuptools', 'wheel', 'pkg_resources', '_distutils_hack', 'distutils-precedence.pth'}


def require(condition: object, message: str) -> None:
    if not condition:
        raise ValueError(message)


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def path_parts(value: str) -> list[str]:
    require(isinstance(value, str) and value and not value.startswith('/') and '\\' not in value
            and all(part not in {'', '.', '..'} for part in value.split('/')), 'unsafe packaging payload path')
    return value.split('/')


def summary(files: dict[str, str]) -> dict:
    require(bool(files), 'empty packaging library payload')
    return {'files': len(files), 'sha256': digest(json.dumps(files, sort_keys=True, separators=(',', ':')).encode())}


def archive(path: Path, name: str, version: str, expected_sha256: str) -> dict:
    """Produce reviewable observations only after the selected wheel hash matches."""
    require(name in TOOLS and re.fullmatch(r'[a-f0-9]{64}', expected_sha256), 'unknown packaging wheel identity')
    path = Path(path)
    require(path.is_file() and not any(part.is_symlink() for part in [path, *path.parents])
            and path.stat().st_size <= 16 * 1024 * 1024, 'packaging wheel requires a bounded regular file')
    with path.open('rb') as stream:
        data = stream.read(16 * 1024 * 1024 + 1)
    require(len(data) <= 16 * 1024 * 1024 and digest(data) == expected_sha256,
            'packaging wheel bytes differ before inspection')
    files = {}
    with zipfile.ZipFile(io.BytesIO(data)) as wheel:
        entries = wheel.infolist()
        require(0 < len(entries) <= 5000 and len({item.filename for item in entries}) == len(entries)
                and sum(item.file_size for item in entries) <= 64 * 1024 * 1024, 'packaging wheel inventory is incomplete or excessive')
        for item in entries:
            parts = path_parts(item.filename.rstrip('/'))
            mode = stat.S_IFMT(item.external_attr >> 16)
            require(mode in {0, stat.S_IFREG, stat.S_IFDIR} and item.file_size <= 16 * 1024 * 1024
                    and (not item.is_dir() or item.file_size == 0),
                    'packaging wheel contains an alias or excessive member')
            require(not parts[0].endswith('.data'), 'packaging wheel relocation is not admitted')
            if not item.is_dir():
                files[item.filename] = wheel.read(item)
    metadata = files.get(f'{name}-{version}.dist-info/METADATA')
    require(metadata is not None, 'packaging wheel metadata is missing')
    fields = email.parser.BytesParser().parsebytes(metadata)
    require(len(fields.get_all('Name', [])) == 1 and len(fields.get_all('Version', [])) == 1
            and fields['Name'].lower() == name and fields['Version'] == version, 'packaging wheel package or version differs')
    library = {path: data for path, data in files.items() if not path.split('/')[0].endswith('.dist-info')}
    roots = []
    for root in sorted({path.split('/')[0] for path in library}):
        if root in library:
            require(not any(path.startswith(root + '/') for path in library), 'packaging file and directory overlap')
            roots.append({'path': root, 'kind': 'file', 'files': 1, 'sha256': digest(library[root])})
        else:
            contents = {path[len(root) + 1:]: digest(data) for path, data in library.items() if path.startswith(root + '/')}
            roots.append({'path': root, 'kind': 'directory', **summary(contents)})
    require(bool(roots), 'packaging wheel has no library roots')
    vendors = {}
    for path, data in files.items():
        if '/_vendor/' in path and path.endswith('.dist-info/METADATA'):
            item = email.parser.BytesParser().parsebytes(data)
            require(item['Name'] and item['Version'] and item['Name'] not in vendors, 'ambiguous vendored package metadata')
            vendors[item['Name']] = item['Version']
        elif path.endswith('/_vendor/vendor.txt'):
            vendors['vendor.txt'] = data.decode()
    return {'version': version, 'wheel_sha256': expected_sha256, 'roots': roots, 'reported_vendors': vendors}


def manifest(tools: dict) -> dict:
    present = {root['path'] for tool in tools.values() for root in tool['roots']}
    value = {'schema': 1, 'tools': tools, 'absent_roots': sorted(LIBRARY_ROOTS - present)}
    validate(value)
    return value


def validate(value: dict) -> None:
    """Close the source-owned library inventory before using any of its paths."""
    require(isinstance(value, dict) and set(value) == {'schema', 'tools', 'absent_roots'} and type(value['schema']) is int
            and value['schema'] == 1 and isinstance(value['tools'], dict) and set(value['tools']) == TOOLS,
            'packaging payload population is incomplete')
    seen = set()
    for name, tool in value['tools'].items():
        require(isinstance(tool, dict) and set(tool) == {'version', 'wheel_sha256', 'roots', 'reported_vendors'}
                and isinstance(tool['version'], str) and re.fullmatch(r'[0-9]+(?:\.[0-9]+)+', tool['version'])
                and isinstance(tool['wheel_sha256'], str) and re.fullmatch(r'[a-f0-9]{64}', tool['wheel_sha256'])
                and isinstance(tool['reported_vendors'], dict) and len(tool['reported_vendors']) <= 128
                and all(isinstance(key, str) and isinstance(item, str) and len(item) <= 16384
                        for key, item in tool['reported_vendors'].items())
                and isinstance(tool['roots'], list) and 0 < len(tool['roots']) <= 16, 'packaging tool payload is malformed')
        for root in tool['roots']:
            require(isinstance(root, dict) and set(root) == {'path', 'kind', 'files', 'sha256'}, 'packaging root shape differs')
            parts = path_parts(root['path'])
            require(len(parts) == 1 and root['path'] not in seen and root['kind'] in {'file', 'directory'}
                    and type(root['files']) is int and 0 < root['files'] <= 5000
                    and (root['kind'] != 'file' or root['files'] == 1)
                    and isinstance(root['sha256'], str) and re.fullmatch(r'[a-f0-9]{64}', root['sha256']),
                    'packaging root is unsafe or ambiguous')
            seen.add(root['path'])
    require(value['absent_roots'] == sorted(LIBRARY_ROOTS - seen), 'retired packaging library roots are unaccounted')


def installed(value: dict, locations: dict[str, Path] | None = None) -> dict:
    """Hash independent complete library trees, including unlisted or stale bytes."""
    validate(value)
    result = {}
    for name, tool in value['tools'].items():
        base = Path(locations[name] if locations else importlib.metadata.distribution(name).locate_file('.'))
        require(base.is_dir() and not any(part.is_symlink() for part in [base, *base.parents]), 'packaging installation contains an alias')
        require(all(not (base / path).exists() and not (base / path).is_symlink() for path in value['absent_roots']),
                'retired packaging library remains installed')
        roots = []
        for root in tool['roots']:
            path = base / root['path']
            require(not path.is_symlink(), 'packaging library root is an alias')
            if root['kind'] == 'file':
                require(path.is_file() and path.stat().st_size <= 16 * 1024 * 1024, 'packaging library file is missing or excessive')
                roots.append({'path': root['path'], 'kind': 'file', 'files': 1, 'sha256': digest(path.read_bytes())})
            else:
                require(path.is_dir(), 'packaging library directory is missing')
                files = {}; total = 0
                for member in sorted(path.rglob('*')):
                    require(not member.is_symlink(), 'packaging library contains an alias')
                    if member.is_file():
                        total += member.stat().st_size
                        require(len(files) < 5000 and member.stat().st_size <= 16 * 1024 * 1024
                                and total <= 64 * 1024 * 1024, 'packaging library exceeds its byte or member limit')
                        files[member.relative_to(path).as_posix()] = digest(member.read_bytes())
                    else:
                        require(member.is_dir(), 'packaging library contains an unknown file type')
                roots.append({'path': root['path'], 'kind': 'directory', **summary(files)})
        result[name] = roots
    return result


def expected(value: dict) -> dict:
    validate(value)
    return {name: [dict(root) for root in tool['roots']] for name, tool in value['tools'].items()}


def compare(value: dict, observed: dict) -> None:
    validate(value)
    require(isinstance(observed, dict) and set(observed) == TOOLS, 'packaging observation population differs')
    measured = {**value, 'tools': {name: {**tool, 'roots': observed[name]} for name, tool in value['tools'].items()}}
    validate(measured)
    require(observed == expected(value), 'installed packaging library bytes differ from reviewed wheels')
