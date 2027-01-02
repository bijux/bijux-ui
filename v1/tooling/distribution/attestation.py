"""Verify public candidate provenance against the fixed MkDocs producer role."""
from __future__ import annotations

import json
import os
import re
import subprocess
from urllib.parse import parse_qs, unquote

from . import contracts
from .admission import REPOSITORY, REVISION, WORKFLOW, require

PROVENANCE = 'https://slsa.dev/provenance/v1'
SPDX = 'https://spdx.dev/Document/v2.3'


def sbom(value: dict) -> None:
    require(isinstance(value, dict) and value.get('spdxVersion') == 'SPDX-2.3'
            and value.get('SPDXID') == 'SPDXRef-DOCUMENT' and isinstance(value.get('name'), str) and bool(value['name'])
            and isinstance(value.get('documentNamespace'), str) and bool(value['documentNamespace'])
            and isinstance(value.get('packages'), list) and bool(value['packages']), 'populated SPDX evidence is unavailable')


def native_packages(document: dict, expected: dict[str, str], git: dict | None = None) -> dict:
    sbom(document)
    require(isinstance(expected, dict) and bool(expected), 'independent installed package inventory is unavailable')
    observed = set()
    for package in document['packages']:
        require(isinstance(package, dict), 'SPDX package is not an object')
        refs = package.get('externalRefs', [])
        require(isinstance(refs, list), 'SPDX package references are malformed')
        for ref in refs:
            if not isinstance(ref, dict) or ref.get('referenceType') != 'purl': continue
            value = ref.get('referenceLocator')
            if not isinstance(value, str) or not value.startswith('pkg:pypi/'): continue
            identity = value.removeprefix('pkg:pypi/').split('?', 1)[0].split('#', 1)[0]
            require(identity.count('@') == 1, 'Python SPDX package identity is malformed')
            name, version = map(unquote, identity.split('@'))
            require(bool(re.fullmatch(r'[A-Za-z0-9_.-]+', name)) and bool(version), 'Python SPDX package identity is incomplete')
            observed.add((re.sub(r'[-_.]+', '-', name).lower(), version))
    require(set(expected.items()) <= observed, 'SPDX inventory omits an independently observed installed package')
    result = {'installed_packages': len(expected), 'pypi_inventory_entries': len(observed),
              'scope': 'all independently observed top-level packages represented; additional vendored inventory retained'}
    if git is not None:
        require(isinstance(git, dict) and isinstance(git.get('record'), dict)
                and isinstance(git['record'].get('version'), str) and isinstance(git['record'].get('architecture'), str),
                'reviewed Git package is unavailable')
        record = git['record']
        matches = []
        for package in document['packages']:
            if package.get('name') != 'git' or package.get('versionInfo') != record.get('version'):
                continue
            for ref in package.get('externalRefs', []):
                locator = ref.get('referenceLocator') if isinstance(ref, dict) and ref.get('referenceType') == 'purl' else None
                if not isinstance(locator, str) or not locator.startswith('pkg:deb/debian/git@') or '?' not in locator:
                    continue
                version, query = locator.removeprefix('pkg:deb/debian/git@').split('?', 1)
                if unquote(version) == record['version'] and parse_qs(query).get('arch') == [record['architecture']]:
                    matches.append(locator)
        require(len(matches) == 1, 'SPDX inventory omits or duplicates the reviewed Git package')
        result['git_package'] = {'version': record['version'], 'architecture': record['architecture']}
    return result


def statement(result: list, digest: str, kind: str, run: int, attempt: int, predicate=None) -> dict:
    require(isinstance(digest, str) and bool(contracts.DIGEST.fullmatch(digest))
            and type(run) is int and run > 0 and type(attempt) is int and attempt > 0
            and kind in [PROVENANCE, SPDX] and isinstance(result, list), 'verified statement identity is invalid')
    invocation = f'https://github.com/{REPOSITORY}/actions/runs/{run}/attempts/{attempt}'
    matches = []
    for item in result:
        if not isinstance(item, dict): continue
        verification = item.get('verificationResult')
        if not isinstance(verification, dict): continue
        signature = verification.get('signature')
        if not isinstance(signature, dict) or not isinstance(signature.get('certificate'), dict): continue
        if signature['certificate'].get('runInvocationURI') != invocation: continue
        value = verification.get('statement')
        if not isinstance(value, dict) or value.get('predicateType') != kind: continue
        if value.get('subject') != [{'name': contracts.IMAGE, 'digest': {'sha256': digest.removeprefix('sha256:')}}]: continue
        if predicate is not None and value.get('predicate') != predicate: continue
        if kind == SPDX: sbom(value.get('predicate'))
        matches.append(value)
    require(len(matches) == 1, 'a unique verified statement for this image and attempt is unavailable')
    return matches[0]


def verify(reference: str, source: str, run: int, attempt: int, document: dict | None = None) -> dict:
    require(reference.startswith(contracts.IMAGE + '@') and bool(contracts.DIGEST.fullmatch(reference.removeprefix(contracts.IMAGE + '@')))
            and bool(REVISION.fullmatch(source)), 'attestation image or source is invalid')
    require(type(run) is int and run > 0 and type(attempt) is int and attempt > 0, 'workflow attempt is invalid')
    digest = reference.removeprefix(contracts.IMAGE + '@')
    environment = {**os.environ, 'GH_HOST': 'github.com'}
    common = ['gh', 'attestation', 'verify', 'oci://' + reference, '--repo', REPOSITORY,
              '--signer-workflow', REPOSITORY + '/' + WORKFLOW, '--source-digest', source,
              '--source-ref', 'refs/heads/main', '--deny-self-hosted-runners', '--format', 'json']
    def observe(kind: str) -> list:
        command = subprocess.run([*common, '--predicate-type', kind], env=environment,
                                 capture_output=True, timeout=180, check=False)
        require(command.returncode == 0 and len(command.stdout) <= 64 * 1024 * 1024,
                'candidate attestation verification is unavailable')
        return json.loads(command.stdout)
    provenance = statement(observe(PROVENANCE), digest, PROVENANCE, run, attempt)
    dependency = statement(observe(SPDX), digest, SPDX, run, attempt, document)
    return {'schema': 1, 'line': 'mkdocs', 'image': reference, 'source': source, 'run': run, 'attempt': attempt,
            'provenance': provenance, 'sbom': dependency['predicate'], 'signer_workflow': WORKFLOW,
            'source_ref': 'refs/heads/main', 'self_hosted_runners': 'denied'}
