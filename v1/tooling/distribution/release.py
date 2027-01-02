"""Qualify and promote only source-bound MkDocs candidates and reviewed recovery."""
from __future__ import annotations

import argparse
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess

from . import admission, attestation, catalogue, contracts, runtime, transport
from .admission import native_attempt, require


def authorize(source: str) -> dict:
    gate = admission.current(source)
    command = ['node', 'tooling/verification/candidate.ts', source]
    result = subprocess.run(command, cwd=contracts.ROOT.parent, capture_output=True, timeout=180, check=False)
    require(result.returncode == 0 and len(result.stdout) <= 1024 * 1024, 'required UI qualification is unavailable')
    evidence = json.loads(result.stdout)
    require(isinstance(evidence, dict) and type(evidence.get('schema')) is int and evidence['schema'] == 1
            and evidence.get('source') == source
            and all(type(evidence.get(name)) is int and evidence[name] > 0
                    for name in ('verdict_run', 'verdict_attempt', 'browser_run', 'browser_attempt')),
            'required UI qualification identity differs')
    if gate.get('gate_event') == 'push' and ('unit_run' in evidence or 'unit_attempt' in evidence):
        require((evidence.get('unit_run'), evidence.get('unit_attempt')) == (gate.get('gate_run'), gate.get('gate_attempt')),
                'required verdict does not reflect the latest MkDocs producer attempt')
    require(admission.current(source) == gate, 'MkDocs qualification changed during release authorization')
    return {**gate, 'ui_verification': evidence}


def advisory(value: dict, source: str, image_id: str, now: datetime | None = None) -> None:
    profile, digest = contracts.profile()
    require(isinstance(value, dict) and type(value.get('schema')) is int and value['schema'] == 1
            and value.get('line') == 'mkdocs' and value.get('source') == source
            and value.get('image_id') == image_id and value.get('profile_sha256') == digest
            and value.get('required_scopes') == profile['required_advisory_scopes']
            and value.get('coverage') == 'complete' and value.get('disposition') == 'eligible'
            and value.get('errors') == {}, 'complete eligible advisory coverage is unavailable')
    scopes = value.get('scopes')
    require(isinstance(scopes, dict) and set(scopes) == set(profile['required_advisory_scopes'])
            and all(isinstance(item, dict) and item.get('source') == source and item.get('disposition') == 'eligible'
                    for item in scopes.values()), 'an advisory scope is absent, held or has another source')
    retained = value.get('retained_releases')
    rows = catalogue.all_releases()
    require(isinstance(retained, dict) and set(retained) == {row['image'] for row in rows}
            and all(isinstance(retained[row['image']], dict) and retained[row['image']].get('source') == row['source']
                    and retained[row['image']].get('disposition') == 'eligible' for row in rows),
            'retained release advisory coverage is absent, held or has another source')
    observed = datetime.fromisoformat(value['observed_at'].replace('Z', '+00:00'))
    require(observed.tzinfo is not None, 'advisory timestamp has no timezone')
    elapsed = ((now or datetime.now(timezone.utc)) - observed).total_seconds()
    require(0 <= elapsed <= profile['advisory_freshness_seconds'], 'advisory coverage is stale')


def smoke(reference: str, destination: Path) -> dict:
    run = subprocess.run(['python', '-B', str(contracts.ROOT / 'tooling/verify_image.py'), reference, '--bundled'],
                         capture_output=True, timeout=180, check=False)
    (destination / 'consumer.stdout').write_bytes(run.stdout)
    (destination / 'consumer.stderr').write_bytes(run.stderr)
    require(run.returncode == 0 and len(run.stdout) <= 16 * 1024 * 1024, 'public consumer build or failure control did not pass')
    return json.loads(run.stdout)


def verify(reference: str, source: str, run: int, attempt: int, expected: dict, destination: Path,
           image_id: str | None = None) -> dict:
    contracts.not_revoked(reference, source)
    signed = attestation.verify(reference, source, run, attempt)
    access = transport.anonymous(reference, destination)
    observed = runtime.verify(reference, expected, image_id)
    inventory = attestation.native_packages(signed['sbom'], observed['observation']['packages'], expected.get('git_package'))
    consumer = smoke(reference, destination)
    require(consumer.get('image') == observed['image_id'], 'consumer executed another image')
    return {'schema': 1, 'line': 'mkdocs', 'validation': 'passed', 'image': reference, 'source': source,
            'run': run, 'attempt': attempt, 'runtime': observed, 'access': access, 'attestations': signed,
            'sbom_inventory': inventory, 'consumers': consumer, 'production_qualified': False}


def tag_state(result: subprocess.CompletedProcess, tag: str, digest: str) -> str:
    if result.returncode == 0:
        value = json.loads(result.stdout)
        require(isinstance(value, dict) and value.get('digest') == digest, 'candidate tag names a different digest')
        return 'existing'
    error = result.stderr.decode() if isinstance(result.stderr, bytes) else result.stderr
    require(not re.search(r'unauthori[sz]ed|denied|forbidden|authentication', error, re.I), 'candidate tag read is unauthorized')
    require(error.strip() == f'ERROR: {tag}: not found' or bool(re.search(r'\bmanifest unknown\b', error, re.I)),
            'candidate tag state is unavailable')
    return 'missing'


def promote(reference: str, source: str, verified: dict, recovery: dict, advice: dict, gnss: dict) -> dict:
    require(isinstance(verified, dict) and verified.get('validation') == 'passed' and verified.get('image') == reference
            and verified.get('source') == source and (verified.get('run'), verified.get('attempt')) == native_attempt(),
            'current producer verification receipt is unavailable')
    require(isinstance(gnss, dict) and type(gnss.get('schema')) is int and gnss['schema'] == 1 and gnss.get('line') == 'mkdocs'
            and gnss.get('validation') == 'passed' and gnss.get('source') == source and gnss.get('image') == reference
            and type(gnss.get('run')) is int and type(gnss.get('attempt')) is int
            and (gnss.get('run'), gnss.get('attempt')) == native_attempt()
            and isinstance(gnss.get('consumer_revision'), str) and bool(admission.REVISION.fullmatch(gnss['consumer_revision']))
            and type(gnss.get('output_files')) is int and gnss['output_files'] > 0
            and isinstance(gnss.get('manifest_sha256'), str) and bool(re.fullmatch(r'[a-f0-9]{64}', gnss['manifest_sha256']))
            and isinstance(gnss.get('removed_projections'), list) and bool(gnss['removed_projections']),
            'real GNSS source and image qualification is unavailable')
    if recovery.get('kind') == 'source':
        from . import source_recovery
        expected = source_recovery.policy()
        catalogue.first_release()
        require(set(recovery) == {'schema', 'line', 'kind', 'validation', 'source',
                'run', 'attempt', 'source_files', 'wheel_sha256', 'receipts', 'gnss'}
                and type(recovery['schema']) is int and recovery['schema'] == 1 and recovery['line'] == 'mkdocs'
                and recovery['validation'] == 'passed' and recovery['source'] == expected['revision']
                and type(recovery['run']) is int and type(recovery['attempt']) is int
                and recovery['source'] != source and (recovery['run'], recovery['attempt']) == native_attempt()
                and type(recovery['source_files']) is int and recovery['source_files'] > 0
                and isinstance(recovery['wheel_sha256'], str) and bool(re.fullmatch(r'[a-f0-9]{64}', recovery['wheel_sha256']))
                and isinstance(recovery['receipts'], dict) and set(recovery['receipts']) == {'root', 'nested'}
                and all(isinstance(value, str) and bool(re.fullmatch(r'[a-f0-9]{64}', value))
                        for value in recovery['receipts'].values()),
                'verified reviewed source recovery is unavailable')
        fallback = recovery['gnss']
        require(isinstance(fallback, dict) and fallback.get('source') == gnss['consumer_revision']
                and type(fallback.get('output_files')) is int and fallback['output_files'] > 0
                and isinstance(fallback.get('manifest_sha256'), str)
                and bool(re.fullmatch(r'[a-f0-9]{64}', fallback['manifest_sha256']))
                and isinstance(fallback.get('removed_projections'), list) and bool(fallback['removed_projections']),
                'source recovery does not cover the qualified GNSS revision')
        contracts.not_revoked(reference, recovery['source'])
        selected_recovery = recovery
    else:
        row = catalogue.recovery(recovery.get('image', ''))
        require(recovery.get('validation') == 'passed' and all(recovery.get(key) == row[key] for key in ['image', 'source', 'run', 'attempt'])
                and row['image'] != reference, 'distinct reviewed recovery verification is unavailable')
        selected_recovery = {key: row[key] for key in ['image', 'source', 'run', 'attempt']}
    advisory(advice, source, verified['runtime']['image_id'])
    contracts.not_revoked(reference, source)
    attestation.verify(reference, source, *native_attempt())
    authorize(source)
    digest = reference.removeprefix(contracts.IMAGE + '@')
    require(bool(contracts.DIGEST.fullmatch(digest)), 'promotion image is not immutable')
    tag = (contracts.IMAGE + ':mkdocs-v1' if recovery.get('kind') == 'source'
           else contracts.IMAGE + ':mkdocs-0.0.0-candidate.' + source[:12])
    def inspect():
        return subprocess.run(['docker', 'buildx', 'imagetools', 'inspect', tag, '--format', '{{json .Manifest}}'],
                              capture_output=True, timeout=30, check=False)
    if tag_state(inspect(), tag, digest) == 'missing':
        # Registry observation can outlive both source and advisory freshness.
        authorize(source)
        advisory(advice, source, verified['runtime']['image_id'])
        subprocess.run(['docker', 'buildx', 'imagetools', 'create', '--prefer-index=false', '--tag', tag, reference],
                       check=True, timeout=180)
    require(tag_state(inspect(), tag, digest) == 'existing', 'promoted candidate digest changed')
    return {'schema': 1, 'line': 'mkdocs', 'image': reference, 'tag': tag, 'source': source,
            'run': native_attempt()[0], 'attempt': native_attempt()[1], 'recovery': selected_recovery, 'gnss': gnss,
            'qualification': 'limited-candidate', 'production_qualified': False}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('command', choices=['admit', 'runtime', 'verify', 'recovery', 'promote'])
    parser.add_argument('--image')
    parser.add_argument('--image-id')
    parser.add_argument('--artifacts', type=Path, default=contracts.ROOT.parent / 'artifacts/mkdocs-candidate')
    args = parser.parse_args()
    source = admission.context(dict(os.environ))
    admission.checkout(source, contracts.ROOT.parent)
    destination = args.artifacts.absolute()
    require(destination.is_relative_to(contracts.ROOT.parent / 'artifacts')
            and destination == destination.resolve()
            and not any(path.is_symlink() for path in [destination, *destination.parents]), 'release artifacts must be physically owned')
    destination.mkdir(parents=True, exist_ok=True)
    if args.command == 'admit': result = authorize(source)
    elif args.command == 'runtime': result = runtime.verify(args.image, runtime.expectation(source), args.image_id)
    elif args.command == 'verify': result = verify(args.image, source, *native_attempt(), runtime.expectation(source), destination, args.image_id)
    elif args.command == 'recovery':
        row = catalogue.recovery(args.image)
        result = verify(row['image'], row['source'], row['run'], row['attempt'], row['expectation'], destination)
    else:
        def document(name):
            path = destination / (name + '.json')
            data = path.read_bytes()
            digest = os.environ.get('EXPECTED_' + name.upper() + '_SHA256', '')
            require(bool(re.fullmatch(r'[a-f0-9]{64}', digest)) and hashlib.sha256(data).hexdigest() == digest,
                    'original verification artifact changed: ' + name)
            return json.loads(data)
        result = promote(args.image, source, document('verify'), document('recovery'), document('advisory'), document('gnss'))
    data = json.dumps(result, sort_keys=True)
    (destination / (args.command + '.json')).write_text(data + '\n')
    print(data)


if __name__ == '__main__':
    main()
