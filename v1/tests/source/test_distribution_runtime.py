"""Bind runtime observations to source-owned bytes before consumer execution."""
import copy
import json
import unittest
from unittest.mock import patch

from v1.tooling.distribution import runtime

SOURCE = 'a' * 40
IMAGE_ID = 'sha256:' + 'b' * 64


def observation(expected):
    return {**copy.deepcopy(expected), 'source': {'repository': 'https://github.com/bijux/bijux-ui', 'revision': SOURCE},
            'python_executable_sha256': 'c' * 64}


class DistributionRuntimeTests(unittest.TestCase):
    def test_exact_reviewed_lock_and_bundle_form_the_expected_subject(self):
        expected = runtime.expectation(SOURCE)
        self.assertEqual(len(expected['packages']), 39)
        self.assertEqual(expected['packages']['mkdocs-material'], '9.7.7')
        self.assertEqual(expected['bundle_files'], 158)
        runtime.compare(observation(expected), expected)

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
            return json.dumps(observation(expected)).encode() if arguments[-2] == '-c' else b'No broken requirements found.'
        reference = 'bijux-ui-mkdocs-candidate:' + SOURCE
        with patch.object(runtime, 'docker', side_effect=docker):
            self.assertEqual(runtime.verify(reference, expected, IMAGE_ID)['image_id'], IMAGE_ID)
            self.assertEqual(len(calls), 3)
            self.assertTrue(all(IMAGE_ID in call and reference not in call for call in calls[1:]))
            calls.clear()
            with self.assertRaises(ValueError): runtime.verify(reference, expected, 'sha256:' + 'd' * 64)
            self.assertEqual(len(calls), 1)
