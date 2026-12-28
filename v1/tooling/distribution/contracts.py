"""Closed runtime and immutable-image identities for MkDocs candidates."""
from __future__ import annotations

import hashlib
import json
from pathlib import Path
import re

from .admission import OWNER_ID, REPOSITORY, REPOSITORY_ID, REVISION, require
from . import packaging_payloads

ROOT = Path(__file__).resolve().parents[2]
IMAGE = 'ghcr.io/bijux/bijux-ui'
DIGEST = re.compile(r'sha256:[a-f0-9]{64}')
BASE = 'python:3.11-slim@sha256:460ebf263e489b10d56154d7e3f4380623a3dbbb28c1c71d49a0a9766864801d'
SCOPES = ['python-runtime', 'reader-lock', 'diagram-lock', 'python-base', 'runtime-image', 'actions']
HISTORICAL_PROFILE_SHA256 = '6fa6a4978cea88d3034d3c79fe286442e091a53fc1d27279460943389d0ce095'
PACKAGING_TOOLS = {'pip': '26.3', 'setuptools': '84.1.0', 'wheel': '0.47.0'}


def policy_bytes(path: Path) -> bytes:
    require(path.is_file() and not any(part.is_symlink() for part in [path, *path.parents]),
            'release policy requires a regular physical file')
    with path.open('rb') as stream:
        data = stream.read(1024 * 1024 + 1)
    require(len(data) <= 1024 * 1024, 'release policy exceeds its byte limit')
    return data


def document(path: Path) -> tuple[dict, bytes]:
    data = policy_bytes(path)
    def unique(pairs):
        value = {}
        for key, item in pairs:
            require(key not in value, 'release policy contains a duplicate field')
            value[key] = item
        return value
    value = json.loads(data, object_pairs_hook=unique)
    require(isinstance(value, dict), 'release policy is not an object')
    return value, data


def profile() -> tuple[dict, str]:
    value, data = document(ROOT / 'distribution/runtime-profile.json')
    require(isinstance(value, dict) and set(value) == {'schema', 'line', 'qualification', 'repository',
            'interface', 'runtime', 'base_image', 'release_platforms', 'local_observed_platforms',
            'historical_production_profile_compatibility', 'advisory_freshness_seconds', 'required_advisory_scopes', 'packaging_tools'},
            'runtime profile shape is not admitted')
    require(type(value['schema']) is int and value['schema'] == 2 and value['line'] == 'mkdocs'
            and value['qualification'] == 'limited-candidate'
            and value['historical_production_profile_compatibility'] is False, 'runtime profile scope is not admitted')
    require(value['repository'] == {'id': REPOSITORY_ID, 'owner_id': OWNER_ID, 'name': REPOSITORY}
            and value['interface'] == {'name': 'bijux-ui/mkdocs-image', 'schema': 1,
                                      'template_overrides': ['partials/site-head.html'], 'trusted_configuration': True},
            'runtime interface identity changed')
    lock = policy_bytes(ROOT / 'shared/bijux-docs/security/runtime/requirements.lock')
    tools = policy_bytes(ROOT / 'distribution/packaging-tools.lock')
    payloads, payload_bytes = document(ROOT / 'distribution/packaging-payloads.json')
    packaging_payloads.validate(payloads)
    entries = [re.fullmatch(r'(pip|setuptools|wheel)==([0-9]+(?:\.[0-9]+)+) --hash=sha256:([a-f0-9]{64})', line)
               for line in tools.decode().splitlines()]
    require(len(entries) == 3 and all(entries) and len({entry[1] for entry in entries}) == 3
            and {entry[1]: entry[2] for entry in entries} == PACKAGING_TOOLS
            and all(payloads['tools'][entry[1]]['version'] == entry[2]
                    and payloads['tools'][entry[1]]['wheel_sha256'] == entry[3] for entry in entries),
            'packaging lock and reviewed library payload identities differ')
    require(isinstance(value['runtime'], dict) and value['runtime'].get('ensurepip') is False
            and value['runtime'] == {'implementation': 'CPython', 'version': '3.11.18', 'material': '9.7.7',
                                'requirements_sha256': hashlib.sha256(lock).hexdigest(),
                                'packaging_requirements_sha256': hashlib.sha256(tools).hexdigest(),
                                'packaging_payloads_sha256': hashlib.sha256(payload_bytes).hexdigest(), 'ensurepip': False},
            'runtime lock or packaging payload identity changed')
    require(value['base_image'] == BASE and value['release_platforms'] == ['linux/amd64']
            and value['local_observed_platforms'] == ['linux/arm64']
            and value['packaging_tools'] == PACKAGING_TOOLS,
            'candidate base, package inventory or platform is not admitted')
    require(type(value['advisory_freshness_seconds']) is int and 0 < value['advisory_freshness_seconds'] <= 86400
            and value['required_advisory_scopes'] == SCOPES, 'advisory scope or freshness is incomplete')
    return value, hashlib.sha256(data).hexdigest()


def image(value: dict, source: str, profile_sha256: str) -> str:
    require(bool(REVISION.fullmatch(source)), 'image source is invalid')
    require(isinstance(value, dict) and isinstance(value.get('Id'), str) and bool(DIGEST.fullmatch(value['Id']))
            and value.get('Os') == 'linux' and value.get('Architecture') == 'amd64', 'image platform or ID is not admitted')
    config = value.get('Config')
    require(isinstance(config, dict) and config.get('User') == '65532:65532'
            and config.get('Entrypoint') == ['python', '-m', 'mkdocs'], 'image execution contract changed')
    labels = config.get('Labels')
    require(isinstance(labels, dict) and labels.get('org.opencontainers.image.source') == 'https://github.com/' + REPOSITORY
            and labels.get('org.opencontainers.image.revision') == source
            and labels.get('io.bijux.ui.line') == 'mkdocs'
            and labels.get('io.bijux.ui.interface') == 'bijux-ui/mkdocs-image@1'
            and labels.get('io.bijux.ui.runtime-profile.sha256') == profile_sha256,
            'image labels do not match the reviewed MkDocs source and profile')
    return value['Id']


def not_revoked(reference: str, source: str) -> None:
    require(reference.startswith(IMAGE + '@') and bool(DIGEST.fullmatch(reference.removeprefix(IMAGE + '@')))
            and bool(REVISION.fullmatch(source)), 'revocation identity is invalid')
    value, _ = document(ROOT / 'distribution/revocations.json')
    require(isinstance(value, dict) and set(value) == {'schema', 'line', 'images'}
            and type(value['schema']) is int and value['schema'] == 1 and value['line'] == 'mkdocs'
            and isinstance(value['images'], list), 'revocation inventory is unavailable')
    for row in value['images']:
        require(isinstance(row, dict) and set(row) == {'image', 'source', 'reason', 'review'}
                and isinstance(row['image'], str) and row['image'].startswith(IMAGE + '@')
                and bool(DIGEST.fullmatch(row['image'].removeprefix(IMAGE + '@')))
                and isinstance(row['source'], str) and bool(REVISION.fullmatch(row['source']))
                and isinstance(row['reason'], str) and 0 < len(row['reason']) <= 2048
                and isinstance(row['review'], str)
                and bool(re.fullmatch(r'https://github\.com/bijux/bijux-ui/(?:pull|issues)/[1-9][0-9]*', row['review'])),
                'revocation record is not reviewable')
        require(row['image'] != reference and row['source'] != source, 'image or source is revoked')
