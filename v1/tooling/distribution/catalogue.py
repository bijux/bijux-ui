"""Select recovery only from the reviewed immutable release inventory."""
from __future__ import annotations

import re

from . import contracts, runtime
from .admission import REVISION, require

EXPECTED = {'schema', 'source', 'profile_sha256', 'python', 'implementation', 'system', 'machine',
            'packages', 'interface_sha256', 'notice_sha256', 'bundle_sha256', 'bundle_files'}


def expectation(value: dict, source: str) -> None:
    runtime.probe_contract(value)
    keys = EXPECTED if value['schema'] == 1 else EXPECTED | {'packaging_payloads', 'bootstrap'}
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
    selected = [row for row in releases() if row['image'] == reference]
    require(len(selected) == 1, 'recovery image is not in the reviewed release inventory')
    row = selected[0]
    contracts.not_revoked(row['image'], row['source'])
    return row
