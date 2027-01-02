"""Read the signed first-release record without trusting a mutable tag alone."""
from __future__ import annotations

import hashlib
from datetime import date
import json
from pathlib import Path
import re
import subprocess
import tempfile

from . import attestation, contracts
from .admission import REPOSITORY, REVISION, WORKFLOW, require


def releases() -> list[dict]:
    route = 'repos/' + REPOSITORY + '/releases/tags/mkdocs-v1'
    result = subprocess.run(['gh', 'api', route], capture_output=True, timeout=30, check=False)
    if result.returncode:
        require(b'HTTP 404' in result.stderr, 'supported release metadata is unavailable')
        return []
    require(len(result.stdout) <= 1024 * 1024, 'supported release metadata is too large')
    metadata = json.loads(result.stdout)
    require(isinstance(metadata, dict) and metadata.get('tag_name') == 'mkdocs-v1'
            and metadata.get('draft') is False and metadata.get('prerelease') is False
            and isinstance(metadata.get('assets'), list), 'supported release is invalid')
    assets = [item for item in metadata['assets'] if item.get('name') == 'support.json']
    require(len(assets) == 1 and isinstance(assets[0].get('digest'), str)
            and bool(re.fullmatch(r'sha256:[a-f0-9]{64}', assets[0]['digest'])), 'signed support record is unavailable')
    parent = contracts.ROOT.parent / 'artifacts/support-observation'
    require(not any(path.is_symlink() for path in (parent, *parent.parents)), 'support observation path is linked')
    parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=parent) as directory:
        download = subprocess.run(['gh', 'release', 'download', 'mkdocs-v1', '--repo', REPOSITORY,
                                   '--pattern', 'support.json', '--dir', directory],
                                  capture_output=True, timeout=60, check=False)
        path = Path(directory) / 'support.json'
        require(download.returncode == 0 and path.is_file() and not path.is_symlink(), 'support record could not be downloaded')
        data = path.read_bytes()
        digest = hashlib.sha256(data).hexdigest()
        require(len(data) <= 1024 * 1024 and assets[0]['digest'] == 'sha256:' + digest, 'support record bytes changed')
        value = json.loads(data)
        require(isinstance(value, dict) and type(value.get('schema')) is int and value['schema'] == 1
                and value.get('line') == 'mkdocs' and value.get('qualification') == 'supported'
                and value.get('production_qualified') is True and value.get('platform') == 'linux/amd64'
                and value.get('support_owner') == 'bijux' and isinstance(value.get('source'), str)
                and isinstance(value.get('support_until'), str)
                and bool(REVISION.fullmatch(value['source'])) and isinstance(value.get('image'), str)
                and value['image'].startswith(contracts.IMAGE + '@')
                and bool(contracts.DIGEST.fullmatch(value['image'].removeprefix(contracts.IMAGE + '@')))
                and type(value.get('run')) is int and value['run'] > 0
                and type(value.get('attempt')) is int and value['attempt'] > 0
                and type(value.get('support_attempt')) is int and value['support_attempt'] >= value['attempt']
                and isinstance(value.get('expectation'), dict), 'supported release record is invalid')
        require(date.fromisoformat(value['support_until']).isoformat() == value['support_until'], 'support window is invalid')
        reference = subprocess.run(['gh', 'api', 'repos/' + REPOSITORY + '/git/ref/tags/mkdocs-v1'],
                                   capture_output=True, timeout=30, check=False)
        require(reference.returncode == 0, 'support tag is unavailable')
        target = json.loads(reference.stdout).get('object', {})
        require(target.get('type') == 'commit' and target.get('sha') == value['source'], 'support tag targets another source')
        verification = subprocess.run(['gh', 'attestation', 'verify', str(path), '--repo', REPOSITORY,
            '--signer-workflow', REPOSITORY + '/' + WORKFLOW, '--source-digest', value['source'],
            '--source-ref', 'refs/heads/main', '--deny-self-hosted-runners', '--format', 'json'],
            capture_output=True, timeout=180, check=False)
        require(verification.returncode == 0 and len(verification.stdout) <= 16 * 1024 * 1024,
                'support record attestation is unavailable')
        observed = json.loads(verification.stdout)
        invocation = f"https://github.com/{REPOSITORY}/actions/runs/{value['run']}/attempts/{value['support_attempt']}"
        matches = []
        for item in observed if isinstance(observed, list) else []:
            checked = item.get('verificationResult', {}) if isinstance(item, dict) else {}
            certificate = checked.get('signature', {}).get('certificate', {})
            statement = checked.get('statement', {})
            if (certificate.get('runInvocationURI') == invocation and statement.get('predicateType') == attestation.PROVENANCE
                    and any(subject.get('digest', {}).get('sha256') == digest for subject in statement.get('subject', [])
                            if isinstance(subject, dict))):
                matches.append(statement)
        require(len(matches) == 1, 'support record is not attested by its claimed producer attempt')
        contracts.not_revoked(value['image'], value['source'])
        return [{key: value[key] for key in ('image', 'source', 'run', 'attempt', 'expectation')}]
