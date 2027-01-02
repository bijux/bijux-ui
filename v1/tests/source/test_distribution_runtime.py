"""Bind runtime observations to source-owned bytes before consumer execution."""
import copy
import json
import unittest
from unittest.mock import patch

from v1.tooling.distribution import packaging_payloads, runtime

SOURCE = 'a' * 40
IMAGE_ID = 'sha256:' + 'b' * 64


def observation(expected):
    value = {**copy.deepcopy(expected), 'source': {'repository': 'https://github.com/bijux/bijux-ui', 'revision': SOURCE},
             'python_executable_sha256': 'c' * 64}
    if 'packaging_payloads' in expected:
        value['packaging_payloads'] = packaging_payloads.expected(expected['packaging_payloads'])
    return value


class DistributionRuntimeTests(unittest.TestCase):
    def test_equal_package_versions_cannot_hide_changed_vendor_bytes_or_bootstrap(self):
        expected = runtime.expectation(SOURCE)
        expected['packaging_payloads'] = packaging_payloads.manifest({name: {
            'version': expected['packages'][name], 'wheel_sha256': 'd' * 64, 'reported_vendors': {},
            'roots': [{'path': name, 'kind': 'directory', 'files': 1, 'sha256': 'e' * 64}],
        } for name in packaging_payloads.TOOLS})
        expected['bootstrap'] = {'ensurepip': False}
        runtime.compare(observation(expected), expected)
        changed = observation(expected)
        changed['packaging_payloads']['setuptools'][0]['sha256'] = 'f' * 64
        self.assertEqual(changed['packages'], expected['packages'])
        with self.assertRaises(ValueError): runtime.compare(changed, expected)
        changed = observation(expected); changed['bootstrap'] = {'ensurepip': True}
        with self.assertRaises(ValueError): runtime.compare(changed, expected)

    def test_exact_reviewed_lock_and_bundle_form_the_expected_subject(self):
        expected = runtime.expectation(SOURCE)
        self.assertEqual(len(expected['packages']), 39)
        self.assertEqual(expected['packages']['mkdocs-material'], '9.7.7')
        self.assertEqual(expected['git_package']['installed_version'], '1:2.47.3-0+deb13u1')
        self.assertEqual({name: expected['packages'][name] for name in packaging_payloads.TOOLS},
                         {'pip': '26.3', 'setuptools': '84.1.0', 'wheel': '0.47.0'})
        self.assertEqual(expected['bundle_files'], 162)
        runtime.compare(observation(expected), expected)

    def test_historical_profile_remains_explicit_without_downgrading_current_payload_checks(self):
        current = runtime.expectation(SOURCE)
        historical = {name: value for name, value in current.items() if name in runtime.EXPECTED}
        historical.update(schema=1, profile_sha256=runtime.contracts.HISTORICAL_PROFILE_SHA256)
        historical['packages'] = {**historical['packages'], 'pip': '24.0', 'setuptools': '79.0.1', 'wheel': '0.46.3'}
        runtime.compare(observation(historical), historical)
        self.assertEqual(runtime.probe_contract(historical), {'schema': 1})
        with self.assertRaises(ValueError): runtime.probe_contract({**historical, 'profile_sha256': current['profile_sha256']})
        with self.assertRaises(ValueError): runtime.probe_contract({**current, 'schema': 1})
        changed = observation(current); changed['bootstrap'] = {'ensurepip': 0}
        with self.assertRaises(ValueError): runtime.compare(changed, current)
        previous = {key: value for key, value in current.items() if key != 'git_package'}
        previous['profile_sha256'] = runtime.contracts.PREVIOUS_PROFILE_SHA256
        self.assertFalse(runtime.probe_contract(previous)['git_package'])
        with self.assertRaises(ValueError):
            runtime.probe_contract({**previous, 'profile_sha256': current['profile_sha256']})

    def test_changed_profile_source_runtime_bundle_and_package_closure_refuse(self):
        expected = runtime.expectation(SOURCE)
        for key in ['source', 'profile_sha256', 'interface_sha256', 'notice_sha256', 'bundle_sha256',
                    'bundle_files', 'python', 'implementation', 'system', 'machine', 'python_executable_sha256']:
            changed = observation(expected);changed[key] = None
            with self.subTest(key=key), self.assertRaises(ValueError): runtime.compare(changed, expected)
        for packages in [{}, {**expected['packages'], 'mkdocs-material': '0.0.0'}, {**expected['packages'], 'unreviewed': '1.0'}]:
            changed = observation(expected);changed['packages'] = packages
            with self.assertRaises(ValueError): runtime.compare(changed, expected)
        with self.assertRaises(ValueError): runtime.compare({**observation(expected), 'schema': True}, expected)
        with self.assertRaises(ValueError): runtime.compare(observation(expected), {**expected, 'source': None})
        for key in ('installed_version', 'binary_sha256'):
            changed = observation(expected)
            changed['git_package'][key] = 'different'
            with self.subTest(git=key), self.assertRaises(ValueError): runtime.compare(changed, expected)
        changed = observation(expected)
        changed['git_package']['record']['schema'] = True
        with self.assertRaises(ValueError): runtime.compare(changed, expected)
        altered = copy.deepcopy(expected)
        altered['git_package']['record']['archive_url'] = 'https://example.invalid/git.deb'
        with self.assertRaises(ValueError): runtime.probe_contract(altered)

    def test_executed_runtime_uses_inspected_image_id_and_refuses_a_replaced_build(self):
        expected = runtime.expectation(SOURCE)
        image = {'Id': IMAGE_ID, 'Os': 'linux', 'Architecture': 'amd64', 'Config': {
            'User': '65532:65532', 'Entrypoint': ['python', '-m', 'mkdocs'], 'Labels': {
                'org.opencontainers.image.source': 'https://github.com/bijux/bijux-ui',
                'org.opencontainers.image.revision': SOURCE, 'io.bijux.ui.line': 'mkdocs',
                'io.bijux.ui.interface': 'bijux-ui/mkdocs-image@1',
                'io.bijux.ui.runtime-profile.sha256': expected['profile_sha256']}}}
        calls = []
        def docker(arguments, **kwargs):
            calls.append(arguments)
            if arguments[:2] == ['image', 'inspect']: return json.dumps([image]).encode()
            return json.dumps(observation(expected)).encode() if '-c' in arguments else b'No broken requirements found.'
        reference = 'bijux-ui-mkdocs-candidate:' + SOURCE
        with patch.object(runtime, 'docker', side_effect=docker):
            self.assertEqual(runtime.verify(reference, expected, IMAGE_ID)['image_id'], IMAGE_ID)
            self.assertEqual(len(calls), 3)
            self.assertTrue(all(IMAGE_ID in call and reference not in call for call in calls[1:]))
            calls.clear()
            with self.assertRaises(ValueError): runtime.verify(reference, expected, 'sha256:' + 'd' * 64)
            self.assertEqual(len(calls), 1)
