"""Prepare a supported-image record only from the exact verified promotion."""
from __future__ import annotations

import argparse
from datetime import datetime, timedelta, timezone
import hashlib
import json
import os
from pathlib import Path
import re

from . import admission, attestation, catalogue, contracts, release, runtime
from .admission import require


def prepare(source: str, image: str, verified: dict, recovery: dict, advice: dict, promoted: dict) -> dict:
    run, support_attempt = release.native_attempt()
    attempt = promoted.get('attempt') if isinstance(promoted, dict) else None
    require(type(attempt) is int and 1 <= attempt <= support_attempt, 'promotion attempt is invalid')
    require(isinstance(verified, dict) and verified.get('validation') == 'passed'
            and verified.get('image') == image and verified.get('source') == source
            and (verified.get('run'), verified.get('attempt')) == (run, attempt)
            and isinstance(verified.get('runtime'), dict), 'verified image identity is unavailable')
    require(isinstance(promoted, dict) and type(promoted.get('schema')) is int and promoted['schema'] == 1 and promoted.get('line') == 'mkdocs'
            and promoted.get('image') == image and promoted.get('source') == source
            and (promoted.get('run'), promoted.get('attempt')) == (run, attempt)
            and promoted.get('tag') == contracts.IMAGE + ':mkdocs-v1'
            and promoted.get('qualification') == 'limited-candidate' and promoted.get('production_qualified') is False
            and promoted.get('recovery') == (recovery if recovery.get('kind') == 'source' else
                {key: recovery.get(key) for key in ('image', 'source', 'run', 'attempt')}),
            'promotion and recovery identities differ')
    gnss = promoted.get('gnss')
    require(isinstance(gnss, dict) and gnss.get('validation') == 'passed' and gnss.get('image') == image
            and gnss.get('source') == source and (gnss.get('run'), gnss.get('attempt')) == (run, attempt)
            and isinstance(gnss.get('manifest_sha256'), str) and bool(re.fullmatch(r'[a-f0-9]{64}', gnss['manifest_sha256'])),
            'GNSS qualification differs from the supported image')
    catalogue.first_release()
    release.advisory(advice, source, verified['runtime']['image_id'])
    contracts.not_revoked(image, source)
    contracts.not_revoked(image, recovery['source'])
    release.authorize(source)
    attestation.verify(image, source, run, attempt)
    metadata = admission.read(f'actions/runs/{run}')
    require(metadata.get('id') == run and metadata.get('run_attempt') == support_attempt
            and metadata.get('head_sha') == source and metadata.get('repository', {}).get('id') == admission.REPOSITORY_ID,
            'support decision is not bound to the producer run')
    started = datetime.fromisoformat(metadata['created_at'].replace('Z', '+00:00'))
    require(started.tzinfo is not None, 'producer start time is unavailable')
    return {'schema': 1, 'line': 'mkdocs', 'image': image, 'source': source, 'run': run, 'attempt': attempt,
            'support_attempt': support_attempt,
            'expectation': runtime.expectation(source), 'platform': 'linux/amd64', 'recovery': promoted['recovery'], 'gnss': gnss,
            'support_owner': 'bijux', 'support_until': (started.astimezone(timezone.utc) + timedelta(days=365)).date().isoformat(),
            'qualification': 'supported', 'production_qualified': True}


def document(root: Path, name: str) -> dict:
    data = (root / (name + '.json')).read_bytes()
    expected = os.environ.get('EXPECTED_' + name.upper() + '_SHA256', '')
    require(bool(re.fullmatch(r'[a-f0-9]{64}', expected)) and hashlib.sha256(data).hexdigest() == expected,
            'support evidence changed: ' + name)
    value = json.loads(data)
    require(isinstance(value, dict), 'support evidence is not an object')
    return value


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--image', required=True)
    args = parser.parse_args()
    source = admission.context(dict(os.environ))
    admission.checkout(source, contracts.ROOT.parent)
    root = contracts.ROOT.parent / 'artifacts/mkdocs-support'
    require(root.is_dir() and not any(path.is_symlink() for path in (root, *root.parents)), 'support artifacts are unavailable')
    result = prepare(source, args.image, *(document(root, name) for name in ('verify', 'recovery', 'advisory', 'promote')))
    (root / 'support.json').write_text(json.dumps(result, sort_keys=True, indent=2) + '\n')
    print(json.dumps({'image': result['image'], 'source': source, 'support_until': result['support_until']}))


if __name__ == '__main__':
    main()
