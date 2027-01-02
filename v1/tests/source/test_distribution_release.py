"""Keep publication unavailable without complete current source-bound evidence."""
import copy
from datetime import datetime, timedelta, timezone
import json
import subprocess
import unittest
from unittest.mock import patch

from v1.tooling.distribution import contracts, release, runtime, supported

SOURCE = 'a' * 40
IMAGE = contracts.IMAGE + '@sha256:' + 'b' * 64
IMAGE_ID = 'sha256:' + 'c' * 64
NOW = datetime(2026, 12, 28, 1, tzinfo=timezone.utc)


def advice():
    profile, digest = contracts.profile()
    return {'schema': 1, 'line': 'mkdocs', 'source': SOURCE, 'image_id': IMAGE_ID, 'profile_sha256': digest,
            'required_scopes': profile['required_advisory_scopes'], 'coverage': 'complete', 'disposition': 'eligible',
            'errors': {}, 'retained_releases': {}, 'observed_at': NOW.isoformat(),
            'scopes': {name: {'source': SOURCE, 'disposition': 'eligible'} for name in profile['required_advisory_scopes']}}


def gnss():
    return {'schema': 1, 'line': 'mkdocs', 'validation': 'passed', 'source': SOURCE, 'image': IMAGE,
            'run': 10, 'attempt': 1, 'consumer_revision': 'f' * 40, 'output_files': 434,
            'manifest_sha256': 'a' * 64, 'removed_projections': ['docs/overrides/main.html']}


class DistributionReleaseTests(unittest.TestCase):
    def setUp(self):
        unavailable = patch.object(supported, 'releases', return_value=[])
        unavailable.start()
        self.addCleanup(unavailable.stop)

    def test_release_authorization_requires_both_unit_and_required_ui_evidence(self):
        gate = {'schema': 1, 'source': SOURCE}
        evidence = {'schema': 1, 'source': SOURCE, 'verdict_run': 7, 'verdict_attempt': 1,
                    'browser_run': 8, 'browser_attempt': 1}
        with patch.object(release.admission, 'current', return_value=gate), \
             patch.object(release.subprocess, 'run', return_value=subprocess.CompletedProcess([], 0, json.dumps(evidence).encode(), b'')):
            self.assertEqual(release.authorize(SOURCE)['ui_verification'], evidence)
        with patch.object(release.admission, 'current', side_effect=[gate, {**gate, 'gate_attempt': 2}]), \
             patch.object(release.subprocess, 'run', return_value=subprocess.CompletedProcess([], 0, json.dumps(evidence).encode(), b'')), \
             self.assertRaises(ValueError):
            release.authorize(SOURCE)
        for result in (subprocess.CompletedProcess([], 1, b'', b'failed'),
                       subprocess.CompletedProcess([], 0, json.dumps({**evidence, 'source': 'b' * 40}).encode(), b''),
                       subprocess.CompletedProcess([], 0, json.dumps({**evidence, 'schema': True}).encode(), b'')):
            with self.subTest(result=result), patch.object(release.admission, 'current', return_value=gate), \
                 patch.object(release.subprocess, 'run', return_value=result), self.assertRaises(ValueError):
                release.authorize(SOURCE)

    def test_complete_source_profile_image_and_fresh_scopes_are_mandatory(self):
        value = advice()
        release.advisory(value, SOURCE, IMAGE_ID, NOW)
        for key in ['source', 'image_id', 'profile_sha256', 'required_scopes', 'coverage', 'disposition', 'errors', 'schema', 'retained_releases']:
            changed = copy.deepcopy(value);changed[key] = None
            with self.subTest(key=key), self.assertRaises((ValueError, TypeError)):
                release.advisory(changed, SOURCE, IMAGE_ID, NOW)
        for name in value['scopes']:
            changed = copy.deepcopy(value);changed['scopes'][name]['disposition'] = 'held'
            with self.subTest(name=name), self.assertRaises(ValueError): release.advisory(changed, SOURCE, IMAGE_ID, NOW)
        for timestamp in ['2026-12-26T00:00:00Z', '2026-12-29T00:00:00Z', '2026-12-28T00:00:00']:
            with self.subTest(timestamp=timestamp), self.assertRaises(ValueError):
                release.advisory({**value, 'observed_at': timestamp}, SOURCE, IMAGE_ID, NOW)

    def test_release_refuses_verdict_bound_to_an_older_unit_attempt(self):
        gate = {'schema': 1, 'source': SOURCE, 'gate_event': 'push', 'gate_run': 12, 'gate_attempt': 2}
        evidence = {'schema': 1, 'source': SOURCE, 'verdict_run': 7, 'verdict_attempt': 1,
                    'browser_run': 8, 'browser_attempt': 1, 'unit_run': 12, 'unit_attempt': 1}
        with patch.object(release.admission, 'current', return_value=gate), \
             patch.object(release.subprocess, 'run', return_value=subprocess.CompletedProcess([], 0, json.dumps(evidence).encode(), b'')), \
             self.assertRaisesRegex(ValueError, 'latest MkDocs producer'):
            release.authorize(SOURCE)
        # An additional complete dispatch is qualified independently; the verdict still binds its push producer.
        gate['gate_event'] = 'workflow_dispatch'
        with patch.object(release.admission, 'current', return_value=gate), \
             patch.object(release.subprocess, 'run', return_value=subprocess.CompletedProcess([], 0, json.dumps(evidence).encode(), b'')):
            self.assertEqual(release.authorize(SOURCE)['gate_event'], 'workflow_dispatch')

    def test_tag_read_requires_same_digest_or_explicit_missing_not_transport_failure(self):
        tag = contracts.IMAGE + ':mkdocs-0.0.0-candidate.' + SOURCE[:12]
        run = lambda code, out=b'', err=b'': subprocess.CompletedProcess([], code, out, err)
        self.assertEqual(release.tag_state(run(0, json.dumps({'digest': 'sha256:' + 'b' * 64}).encode()), tag, 'sha256:' + 'b' * 64), 'existing')
        self.assertEqual(release.tag_state(run(1, err=f'ERROR: {tag}: not found'.encode()), tag, 'sha256:' + 'b' * 64), 'missing')
        for result in [run(0, b'{"digest":"different"}'), run(1, err=b'network timeout'), run(1, err=b'authentication required: manifest unknown')]:
            with self.assertRaises(ValueError): release.tag_state(result, tag, 'sha256:' + 'b' * 64)

    def test_retained_release_population_cannot_be_omitted_or_relabelled(self):
        value = advice()
        row = {'image': contracts.IMAGE + '@sha256:' + 'd' * 64, 'source': 'e' * 40,
               'expectation': runtime.expectation('e' * 40)}
        with patch.object(release.catalogue, 'releases', return_value=[row]):
            with self.assertRaises(ValueError): release.advisory(value, SOURCE, IMAGE_ID, NOW)
            value['retained_releases'][row['image']] = {'source': SOURCE, 'disposition': 'eligible'}
            with self.assertRaises(ValueError): release.advisory(value, SOURCE, IMAGE_ID, NOW)
            value['retained_releases'][row['image']]['source'] = row['source']
            release.advisory(value, SOURCE, IMAGE_ID, NOW)
            value['retained_releases'][row['image']]['disposition'] = 'held'
            with self.assertRaises(ValueError): release.advisory(value, SOURCE, IMAGE_ID, NOW)

    def test_promotion_preserves_manifest_and_executes_no_image(self):
        digest = 'sha256:' + 'b' * 64
        row = {'image': contracts.IMAGE + '@sha256:' + 'd' * 64, 'source': 'e' * 40, 'run': 9, 'attempt': 1}
        verified = {'validation': 'passed', 'image': IMAGE, 'source': SOURCE, 'run': 10, 'attempt': 1, 'runtime': {'image_id': IMAGE_ID}}
        recovery = {'validation': 'passed', **row}
        calls = []
        def execute(command, **kwargs):
            calls.append(command)
            if command[3] == 'create': return subprocess.CompletedProcess(command, 0)
            if len(calls) == 1: return subprocess.CompletedProcess(command, 1, b'', b'manifest unknown')
            return subprocess.CompletedProcess(command, 0, json.dumps({'digest': digest}).encode(), b'')
        with patch.object(release, 'native_attempt', return_value=(10, 1)), patch.object(release.catalogue, 'recovery', return_value=row), \
             patch.object(release, 'advisory') as admitted, patch.object(release.contracts, 'not_revoked'), \
             patch.object(release.attestation, 'verify') as signed, patch.object(release, 'authorize') as current, \
             patch.object(release.subprocess, 'run', side_effect=execute):
            self.assertEqual(release.promote(IMAGE, SOURCE, verified, recovery, advice(), gnss())['image'], IMAGE)
            self.assertEqual(admitted.call_count, 2);signed.assert_called_once_with(IMAGE, SOURCE, 10, 1)
            self.assertEqual(current.call_args_list, [unittest.mock.call(SOURCE), unittest.mock.call(SOURCE)])
        self.assertEqual(len(calls), 3)
        self.assertIn('--prefer-index=false', calls[1])
        self.assertTrue(all(command[:3] == ['docker', 'buildx', 'imagetools'] for command in calls))

    def test_other_attempt_or_unreviewed_recovery_refuses_before_mutation(self):
        with patch.object(release, 'native_attempt', return_value=(10, 1)), patch.object(release.subprocess, 'run') as execute:
            with self.assertRaises(ValueError): release.promote(IMAGE, SOURCE, {'validation': 'passed', 'image': IMAGE, 'source': SOURCE, 'run': 10, 'attempt': 2}, {}, {}, gnss())
            execute.assert_not_called()

    def test_first_source_recovery_requires_the_reviewed_source_and_current_receipt(self):
        from v1.tooling.distribution import source_recovery
        verified = {'validation': 'passed', 'image': IMAGE, 'source': SOURCE, 'run': 10, 'attempt': 1, 'runtime': {'image_id': IMAGE_ID}}
        fallback = {'schema': 1, 'line': 'mkdocs', 'kind': 'source', 'validation': 'passed',
                    'source': 'e' * 40, 'run': 10, 'attempt': 1, 'source_files': 5, 'wheel_sha256': 'f' * 64,
                    'receipts': {'root': 'a' * 64, 'nested': 'b' * 64},
                    'gnss': {'source': 'f' * 40, 'output_files': 434, 'manifest_sha256': 'c' * 64,
                             'removed_projections': ['docs/overrides/main.html']}}
        result = subprocess.CompletedProcess([], 0, json.dumps({'digest': 'sha256:' + 'b' * 64}).encode(), b'')
        with patch.object(release, 'native_attempt', return_value=(10, 1)), \
             patch.object(source_recovery, 'policy', return_value={'revision': 'e' * 40}), \
             patch.object(release.catalogue, 'first_release'), patch.object(release.contracts, 'not_revoked'), \
             patch.object(release, 'advisory'), patch.object(release.attestation, 'verify'), \
             patch.object(release, 'authorize'), patch.object(release.subprocess, 'run', return_value=result):
            self.assertEqual(release.promote(IMAGE, SOURCE, verified, fallback, advice(), gnss())['recovery'], fallback)
            for change in ({'source': SOURCE}, {'source': 'd' * 40}, {'attempt': True}, {'receipts': {}},
                           {'wheel_sha256': 'bad'}, {'source_files': 0}, {'gnss': {}}):
                with self.subTest(change=change), self.assertRaises(ValueError):
                    release.promote(IMAGE, SOURCE, verified, {**fallback, **change}, advice(), gnss())
            for change in ({'image': 'other'}, {'source': 'd' * 40}, {'attempt': 2}, {'manifest_sha256': 'bad'},
                           {'removed_projections': []}):
                with self.subTest(gnss=change), self.assertRaises(ValueError):
                    release.promote(IMAGE, SOURCE, verified, fallback, advice(), {**gnss(), **change})

    def test_missing_tag_inspection_cannot_outlive_current_source_or_fresh_advisories(self):
        for boundary in ['main', 'clock']:
            state = {'inspected': False};calls = []
            row = {'image': contracts.IMAGE + '@sha256:' + 'd' * 64, 'source': 'e' * 40, 'run': 9, 'attempt': 1}
            verified = {'validation': 'passed', 'image': IMAGE, 'source': SOURCE, 'run': 10, 'attempt': 1, 'runtime': {'image_id': IMAGE_ID}}
            def execute(command, **kwargs):
                calls.append(command)
                if command[3] == 'create': return subprocess.CompletedProcess(command, 0)
                if not state['inspected']:
                    state['inspected'] = True
                    return subprocess.CompletedProcess(command, 1, b'', b'manifest unknown')
                return subprocess.CompletedProcess(command, 0, json.dumps({'digest': 'sha256:' + 'b' * 64}).encode(), b'')
            def current(source):
                if boundary == 'main' and state['inspected']: raise ValueError('main changed during inspection')
            with self.subTest(boundary=boundary), patch.object(release, 'native_attempt', return_value=(10, 1)), \
                 patch.object(release.catalogue, 'recovery', return_value=row), patch.object(release.contracts, 'not_revoked'), \
                 patch.object(release.attestation, 'verify'), patch.object(release, 'authorize', side_effect=current), \
                 patch.object(release.subprocess, 'run', side_effect=execute), patch.object(release, 'datetime', wraps=datetime) as clock:
                clock.now.side_effect = lambda zone: NOW + timedelta(days=2) if boundary == 'clock' and state['inspected'] else NOW
                with self.assertRaises(ValueError): release.promote(IMAGE, SOURCE, verified, {'validation': 'passed', **row}, advice(), gnss())
                self.assertFalse(any(command[3] == 'create' for command in calls), 'no tag mutation may follow a stale inspection boundary')

    def test_native_attempt_rejects_missing_zero_and_noncanonical_values(self):
        for value in ['', '0', '01', '-1', 'true']:
            with patch.dict(release.os.environ, {'GITHUB_RUN_ID': value, 'GITHUB_RUN_ATTEMPT': '1'}), self.assertRaises(ValueError): release.native_attempt()
        with patch.dict(release.os.environ, {'GITHUB_RUN_ID': '123', 'GITHUB_RUN_ATTEMPT': '2'}): self.assertEqual(release.native_attempt(), (123, 2))
