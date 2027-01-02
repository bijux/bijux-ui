"""Select recovery only from the reviewed immutable release inventory."""
from __future__ import annotations

import re
import os
import subprocess

from . import contracts, runtime
from .admission import REVISION, require

EXPECTED = {'schema', 'source', 'profile_sha256', 'python', 'implementation', 'system', 'machine',
            'packages', 'interface_sha256', 'notice_sha256', 'bundle_sha256', 'bundle_files'}


def expectation(value: dict, source: str) -> None:
    runtime.probe_contract(value)
    keys = EXPECTED if value['schema'] == 1 else EXPECTED | {'packaging_payloads', 'bootstrap'}
    if 'git_package' in value:
        keys |= {'git_package'}
    require(isinstance(value, dict) and set(value) == keys
            and value['source'] == source and value['implementation'] == 'CPython'
            and value['system'] == 'Linux' and value['machine'] == 'x86_64', 'reviewed recovery expectation is incomplete')
    require(isinstance(value['python'], str) and bool(re.fullmatch(r'3\.11\.[0-9]+', value['python']))
            and int(value['python'].split('.')[-1]) >= 18, 'recovery runtime is outside the supported interface')
    for name in ['profile_sha256', 'interface_sha256', 'notice_sha256', 'bundle_sha256']:
        require(isinstance(value[name], str) and bool(re.fullmatch(r'[a-f0-9]{64}', value[name])), 'recovery fingerprint is unavailable')
    packages = value['packages']
    require(isinstance(packages, dict) and 0 < len(packages) <= 128
            and all(isinstance(name, str) and bool(re.fullmatch(r'[a-z0-9-]+', name))
                    and isinstance(version, str) and 0 < len(version) <= 100 for name, version in packages.items())
            and type(value['bundle_files']) is int and value['bundle_files'] > 0, 'recovery inventory is incomplete')


def releases() -> list[dict]:
    value, _ = contracts.document(contracts.ROOT / 'distribution/releases.json')
    require(isinstance(value, dict) and set(value) == {'schema', 'line', 'releases'}
            and type(value['schema']) is int and value['schema'] == 1 and value['line'] == 'mkdocs'
            and isinstance(value['releases'], list) and len(value['releases']) <= 128, 'release inventory is unavailable')
    seen = set()
    for row in value['releases']:
        require(isinstance(row, dict) and set(row) == {'image', 'source', 'run', 'attempt', 'expectation'}
                and isinstance(row['image'], str) and row['image'].startswith(contracts.IMAGE + '@')
                and bool(contracts.DIGEST.fullmatch(row['image'].removeprefix(contracts.IMAGE + '@')))
                and row['image'] not in seen and isinstance(row['source'], str) and bool(REVISION.fullmatch(row['source']))
                and type(row['run']) is int and row['run'] > 0 and type(row['attempt']) is int and row['attempt'] > 0,
                'release identity is malformed or duplicated')
        expectation(row['expectation'], row['source'])
        seen.add(row['image'])
    return value['releases']


def recovery(reference: str) -> dict:
    selected = [row for row in all_releases() if row['image'] == reference]
    require(len(selected) == 1, 'recovery image is not in the reviewed release inventory')
    row = selected[0]
    contracts.not_revoked(row['image'], row['source'])
    return row


def all_releases() -> list[dict]:
    from . import supported
    rows = [*releases(), *supported.releases()]
    require(len({row['image'] for row in rows}) == len(rows), 'supported release is duplicated')
    for row in rows:
        expectation(row['expectation'], row['source'])
    return rows


def first_release_history() -> None:
    """Require a complete history with no earlier reviewed release."""
    require(not releases(), 'reviewed releases already exist')
    root = contracts.ROOT.parent
    environment = {key: value for key, value in os.environ.items() if not key.startswith('GIT_')}
    environment.update(GIT_CONFIG_NOSYSTEM='1', GIT_CONFIG_GLOBAL=os.devnull, GIT_NO_REPLACE_OBJECTS='1',
                       GIT_OPTIONAL_LOCKS='0', GIT_NO_LAZY_FETCH='1')
    shallow = subprocess.run(['git', '-c', 'core.fsmonitor=false', '-C', str(root), 'rev-parse', '--is-shallow-repository'],
                             env=environment, capture_output=True, text=True, timeout=30, check=False)
    require(shallow.returncode == 0 and shallow.stdout.strip() == 'false', 'release inventory history must be complete')
    history = subprocess.run(['git', '-c', 'core.fsmonitor=false', '-C', str(root), 'log', '--format=%H', '--full-history', '--',
                              'v1/distribution/releases.json'], env=environment, capture_output=True, text=True, timeout=30, check=False)
    revisions = history.stdout.splitlines()
    require(history.returncode == 0 and bool(revisions) and len(revisions) <= 1000
            and all(REVISION.fullmatch(revision) for revision in revisions), 'release inventory history is unavailable')
    import json
    def unique(pairs):
        value = {}
        for key, item in pairs:
            require(key not in value, 'historical release inventory contains duplicate fields')
            value[key] = item
        return value
    for revision in revisions:
        old = subprocess.run(['git', '-c', 'core.fsmonitor=false', '-C', str(root), 'show', f'{revision}:v1/distribution/releases.json'],
                             env=environment, capture_output=True, text=True, timeout=30, check=False)
        require(old.returncode == 0 and len(old.stdout) <= 1024 * 1024, 'release inventory history is incomplete')
        value = json.loads(old.stdout, object_pairs_hook=unique)
        require(isinstance(value, dict) and set(value) == {'schema', 'line', 'releases'}
                and type(value.get('schema')) is int and value['schema'] == 1 and value.get('line') == 'mkdocs'
                and isinstance(value.get('releases'), list) and not value['releases'],
                'release inventory previously contained a release')


def first_release() -> None:
    """Refuse first-release recovery when a reviewed or published release already exists."""
    first_release_history()
    for route in ('releases/tags/mkdocs-v1', 'git/ref/tags/mkdocs-v1'):
        remote = subprocess.run(['gh', 'api', 'repos/bijux/bijux-ui/' + route],
                                capture_output=True, text=True, timeout=30, check=False)
        require(remote.returncode != 0 and 'HTTP 404' in remote.stderr,
                'first-release marker already exists or is unavailable')
