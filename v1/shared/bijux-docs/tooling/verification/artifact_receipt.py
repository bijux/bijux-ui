"""Compare a versioned build receipt with independently observed inputs."""


def manifest(files: dict[str, str], configuration: str, origin: dict[str, object]) -> dict:
    """Describe the actual output and HTML routes using only supplied values."""
    from pathlib import PurePosixPath
    import re

    if not isinstance(files, dict) or not isinstance(configuration, str) or not configuration or not isinstance(origin, dict):
        raise ValueError('artifact manifest inputs are invalid')
    if any(not isinstance(name, str) for name in files):
        raise ValueError('artifact file inventory is invalid')
    routes = {}
    for name, digest in sorted(files.items()):
        if (not isinstance(name, str) or not name or name.startswith('/') or PurePosixPath(name).as_posix() != name
                or any(part in ('', '.', '..') for part in name.split('/'))
                or not isinstance(digest, str) or not re.fullmatch('[a-f0-9]{64}', digest)):
            raise ValueError('artifact file inventory is invalid')
        if name == 'index.html':
            routes['/'] = name
        elif name.endswith('/index.html'):
            routes['/' + name[:-len('index.html')]] = name
        elif name.endswith('.html'):
            routes['/' + name] = name
    return {'schema': 1, 'configuration': configuration, 'origin': origin, 'files': dict(files), 'routes': routes}


def compare(receipt: object, observed: object) -> None:
    """Reject mismatched build inputs or output without accessing a provider."""
    if not isinstance(receipt, dict) or not isinstance(observed, dict):
        raise ValueError('build receipt and observed state must be objects')
    if type(receipt.get('schema')) is not int or receipt['schema'] != 1 or receipt.get('line') != 'mkdocs':
        raise ValueError('unsupported MkDocs build receipt')
    required = {'configuration', 'input', 'git_history', 'bundle', 'output', 'interface', 'interface_sha256',
                'source', 'profile_sha256', 'platform', 'python', 'notice_sha256', 'packages'}
    if set(observed) != required or any(receipt.get(key) != observed[key] for key in required):
        raise ValueError('input, bundled assets or output differ from the build receipt')

    if 'artifact_manifest' in receipt and receipt['artifact_manifest'] != manifest(observed['output'], observed['configuration'], observed['source']):
        raise ValueError('artifact manifest differs from the observed output')
