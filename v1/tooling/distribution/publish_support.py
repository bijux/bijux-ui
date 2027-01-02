"""Publish a signed first-release record without replacing existing releases."""
from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
import re
import subprocess

from . import admission, catalogue, contracts, release, supported
from .admission import require


def publish(source: str, record: Path, expected: str) -> dict:
    require(record.is_file() and not any(path.is_symlink() for path in (record, *record.parents)),
            'support record is unavailable')
    data = record.read_bytes()
    require(bool(re.fullmatch(r'[a-f0-9]{64}', expected)) and hashlib.sha256(data).hexdigest() == expected,
            'support record changed before publication')
    value = json.loads(data)
    run, attempt = release.native_attempt()
    require(isinstance(value, dict) and type(value.get('schema')) is int and value['schema'] == 1 and value.get('line') == 'mkdocs'
            and value.get('source') == source and value.get('run') == run and type(value.get('attempt')) is int
            and 1 <= value['attempt'] <= attempt and type(value.get('support_attempt')) is int
            and value['attempt'] <= value['support_attempt'] <= attempt and isinstance(value.get('image'), str)
            and value['image'].startswith(contracts.IMAGE + '@')
            and bool(contracts.DIGEST.fullmatch(value['image'].removeprefix(contracts.IMAGE + '@')))
            and value.get('production_qualified') is True and value.get('qualification') == 'supported',
            'support record identity differs')
    probe = subprocess.run(['gh', 'api', 'repos/' + admission.REPOSITORY + '/releases/tags/mkdocs-v1'],
                           capture_output=True, timeout=30, check=False)
    require(probe.returncode == 0 or b'HTTP 404' in probe.stderr, 'support release metadata is unavailable')
    metadata = json.loads(probe.stdout) if probe.returncode == 0 else None
    if metadata is not None and metadata.get('draft') is False:
        existing = supported.releases()
        require(len(existing) == 1 and existing[0]['image'] == value['image'] and existing[0]['source'] == source
                and existing[0]['run'] == run and existing[0]['attempt'] == value['attempt'],
                'existing support release has another identity')
        assets = [asset for asset in metadata.get('assets', []) if asset.get('name') == 'support.json']
        require(len(assets) == 1 and assets[0].get('digest') == 'sha256:' + expected,
                'existing support record has different bytes')
        return {'schema': 1, 'validation': 'passed', 'image': value['image'], 'source': source,
                'record_sha256': expected, 'release': 'https://github.com/bijux/bijux-ui/releases/tag/mkdocs-v1'}
    if metadata is None:
        catalogue.first_release()
    else:
        catalogue.first_release_history()
        require(metadata.get('tag_name') == 'mkdocs-v1' and metadata.get('draft') is True
                and metadata.get('target_commitish') == source, 'existing draft is not the intended release')
    release.authorize(source)
    contracts.not_revoked(value['image'], source)
    require(isinstance(value.get('recovery'), dict) and isinstance(value['recovery'].get('source'), str),
            'support recovery identity is unavailable')
    contracts.not_revoked(value['image'], value['recovery']['source'])
    verification = subprocess.run(['gh', 'attestation', 'verify', str(record), '--repo', admission.REPOSITORY,
        '--signer-workflow', admission.REPOSITORY + '/' + admission.WORKFLOW, '--source-digest', source,
        '--source-ref', 'refs/heads/main', '--deny-self-hosted-runners', '--format', 'json'],
        capture_output=True, timeout=180, check=False)
    require(verification.returncode == 0 and len(verification.stdout) <= 16 * 1024 * 1024,
            'support record signature is unavailable')
    observed = json.loads(verification.stdout)
    invocation = f"https://github.com/{admission.REPOSITORY}/actions/runs/{run}/attempts/{value['support_attempt']}"
    require(isinstance(observed, list) and any(item.get('verificationResult', {}).get('signature', {}).get('certificate', {})
            .get('runInvocationURI') == invocation for item in observed if isinstance(item, dict)),
            'support record signature belongs to another producer attempt')
    notes = record.parent / 'release-notes.md'
    body = ('Supported MkDocs v1 image: `' + value['image'] + '`.\n\n'
            'Signed support record SHA-256: `' + expected + '`.\n')
    notes.write_text(body)
    if metadata is None:
        result = subprocess.run(['gh', 'release', 'create', 'mkdocs-v1', str(record), '--repo', admission.REPOSITORY,
            '--target', source, '--title', 'MkDocs v1', '--notes-file', str(notes), '--draft'],
            capture_output=True, timeout=120, check=False)
        require(result.returncode == 0, 'support release draft creation failed')
        metadata = admission.read('releases/tags/mkdocs-v1')
    require(metadata.get('draft') is True and metadata.get('target_commitish') == source
            and metadata.get('body') == body and isinstance(metadata.get('assets'), list),
            'existing draft does not match this signed support record')
    assets = [asset for asset in metadata['assets'] if asset.get('name') == 'support.json']
    require(len(assets) <= 1, 'support record is duplicated')
    if not assets:
        upload = subprocess.run(['gh', 'release', 'upload', 'mkdocs-v1', str(record), '--repo', admission.REPOSITORY],
                                capture_output=True, timeout=120, check=False)
        require(upload.returncode == 0, 'support record upload failed')
        metadata = admission.read('releases/tags/mkdocs-v1')
        assets = [asset for asset in metadata.get('assets', []) if asset.get('name') == 'support.json']
    require(len(assets) == 1 and assets[0].get('digest') == 'sha256:' + expected,
            'draft support record has different bytes')
    reference = subprocess.run(['gh', 'api', 'repos/' + admission.REPOSITORY + '/git/ref/tags/mkdocs-v1'],
                               capture_output=True, timeout=30, check=False)
    require(reference.returncode == 0 or b'HTTP 404' in reference.stderr, 'support tag state is unavailable')
    if reference.returncode == 0:
        target = json.loads(reference.stdout).get('object', {})
        require(target.get('type') == 'commit' and target.get('sha') == source, 'support tag targets another source')
    publication = subprocess.run(['gh', 'release', 'edit', 'mkdocs-v1', '--draft=false', '--repo', admission.REPOSITORY],
                                 capture_output=True, timeout=120, check=False)
    require(publication.returncode == 0, 'support release could not be published')
    published = supported.releases()
    require(len(published) == 1 and published[0]['image'] == value['image'] and published[0]['source'] == source,
            'published support record could not be independently verified')
    return {'schema': 1, 'validation': 'passed', 'image': value['image'], 'source': source,
            'record_sha256': expected, 'release': 'https://github.com/bijux/bijux-ui/releases/tag/mkdocs-v1'}


def main() -> None:
    source = admission.context(dict(os.environ))
    admission.checkout(source, contracts.ROOT.parent)
    record = contracts.ROOT.parent / 'artifacts/mkdocs-support/support.json'
    result = publish(source, record, os.environ.get('EXPECTED_SUPPORT_SHA256', ''))
    (record.parent / 'publication.json').write_text(json.dumps(result, sort_keys=True) + '\n')
    print(json.dumps(result, sort_keys=True))


if __name__ == '__main__':
    main()
