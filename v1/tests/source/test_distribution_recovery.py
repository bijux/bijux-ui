"""Require reviewed recovery identities and an isolated anonymous pull client."""
import copy
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

from v1.tooling.distribution import catalogue, contracts, runtime, supported, transport

SOURCE = 'a' * 40
IMAGE = contracts.IMAGE + '@sha256:' + 'b' * 64


class DistributionRecoveryTests(unittest.TestCase):
    def setUp(self):
        self.parent = contracts.ROOT.parent / 'artifacts/v1/recovery-controls'
        self.parent.mkdir(parents=True, exist_ok=True)
        unavailable = patch.object(supported, 'releases', return_value=[])
        unavailable.start()
        self.addCleanup(unavailable.stop)

    def test_only_complete_reviewed_nonrevoked_recovery_is_selected(self):
        row = {'image': IMAGE, 'source': SOURCE, 'run': 42, 'attempt': 2, 'expectation': runtime.expectation(SOURCE)}
        with tempfile.TemporaryDirectory(dir=self.parent) as directory:
            root = Path(directory);(root / 'distribution').mkdir()
            file = root / 'distribution/releases.json'
            (root / 'distribution/revocations.json').write_text('{"schema":1,"line":"mkdocs","images":[]}')
            with patch.object(contracts, 'ROOT', root):
                file.write_text('{"schema":1,"line":"mkdocs","releases":[]}')
                with self.assertRaises(ValueError): catalogue.recovery(IMAGE)
                file.write_text(json.dumps({'schema': 1, 'line': 'mkdocs', 'releases': [row]}))
                self.assertEqual(catalogue.recovery(IMAGE), row)
                for change in ['missing', 'boolean-attempt', 'duplicate', 'wrong-source', 'unknown-profile']:
                    changed = copy.deepcopy(row)
                    if change == 'missing': changed.pop('run')
                    elif change == 'boolean-attempt': changed['attempt'] = True
                    elif change == 'wrong-source': changed['source'] = 'c' * 40
                    elif change == 'unknown-profile': changed['expectation']['extra'] = 'unreviewed'
                    rows = [changed, copy.deepcopy(row)] if change == 'duplicate' else [changed]
                    file.write_text(json.dumps({'schema': 1, 'line': 'mkdocs', 'releases': rows}))
                    with self.subTest(change=change), self.assertRaises(ValueError): catalogue.recovery(IMAGE)

    def test_first_release_requires_empty_history_and_absent_remote_marker(self):
        def observe(history='{"schema":1,"line":"mkdocs","releases":[]}', remote_error='HTTP 404'):
            def run(command, **kwargs):
                if command[0] == 'gh': return subprocess.CompletedProcess(command, 1, '', remote_error)
                if 'rev-parse' in command: return subprocess.CompletedProcess(command, 0, 'false\n', '')
                if 'log' in command: return subprocess.CompletedProcess(command, 0, SOURCE + '\n', '')
                return subprocess.CompletedProcess(command, 0, history, '')
            return run
        with patch.object(catalogue, 'releases', return_value=[]), patch.object(catalogue.subprocess, 'run', side_effect=observe()):
            catalogue.first_release()
        for history, remote_error in [('{"schema":1,"line":"mkdocs","releases":[{"image":"prior"}]}', 'HTTP 404'),
                                      ('{"broken":true}', 'HTTP 404'),
                                      ('{"schema":1,"line":"mkdocs","releases":[],"releases":[]}', 'HTTP 404'),
                                      ('{"schema":1,"line":"mkdocs","releases":[]}', 'HTTP 403')]:
            with self.subTest(history=history, remote_error=remote_error), patch.object(catalogue, 'releases', return_value=[]), \
                 patch.object(catalogue.subprocess, 'run', side_effect=observe(history, remote_error)), self.assertRaises(ValueError):
                catalogue.first_release()
        with patch.object(catalogue, 'releases', return_value=[{'image': IMAGE}]), self.assertRaises(ValueError):
            catalogue.first_release()

    def test_signed_supported_release_is_included_in_recovery_and_advisory_inventory(self):
        row = {'image': IMAGE, 'source': SOURCE, 'run': 42, 'attempt': 2, 'expectation': runtime.expectation(SOURCE)}
        with patch.object(catalogue, 'releases', return_value=[]), patch.object(supported, 'releases', return_value=[row]), \
             patch.object(contracts, 'not_revoked'):
            self.assertEqual(catalogue.all_releases(), [row])
            self.assertEqual(catalogue.recovery(IMAGE), row)
        with patch.object(catalogue, 'releases', return_value=[row]), patch.object(supported, 'releases', return_value=[row]), \
             self.assertRaises(ValueError):
            catalogue.all_releases()

    def test_anonymous_pull_disables_helpers_and_removes_host_credentials(self):
        calls = []
        def execute(arguments, **kwargs):
            calls.append(arguments)
            if arguments[1] == 'context': return subprocess.CompletedProcess(arguments, 0, 'unix:///var/run/docker.sock\n', '')
            env = kwargs['env'];config = json.loads((Path(env['DOCKER_CONFIG']) / 'config.json').read_text())
            self.assertEqual(config, {'auths': {'ghcr.io': {}}})
            for name in ['DOCKER_CONTEXT', 'DOCKER_AUTH_CONFIG', 'REGISTRY_AUTH_FILE', 'GH_TOKEN', 'GITHUB_TOKEN']:
                self.assertNotIn(name, env)
            return subprocess.CompletedProcess(arguments, 0, b'pulled', b'')
        with tempfile.TemporaryDirectory(dir=self.parent) as directory, patch.object(transport.subprocess, 'run', side_effect=execute):
            with patch.dict(transport.os.environ, {'GH_TOKEN': 'not-a-credential', 'DOCKER_CONTEXT': 'qualified', 'DOCKER_HOST': ''}):
                self.assertEqual(transport.anonymous(IMAGE, Path(directory))['validation'], 'passed')
        self.assertEqual(calls[-1], ['docker', 'pull', '--platform', 'linux/amd64', IMAGE])

    def test_release_policy_refuses_duplicate_fields_and_source_aliases(self):
        with tempfile.TemporaryDirectory(dir=self.parent) as directory:
            root = Path(directory)
            value = root / 'policy.json'
            value.write_text('{"schema":1,"schema":2}')
            with self.assertRaises(ValueError): contracts.document(value)
            value.write_text('{"schema":1}')
            alias = root / 'alias.json';alias.symlink_to(value)
            with self.assertRaises(ValueError): contracts.document(alias)

    def test_remote_endpoint_and_failed_pull_are_unavailable(self):
        with tempfile.TemporaryDirectory(dir=self.parent) as directory:
            with patch.dict(transport.os.environ, {'DOCKER_HOST': 'tcp://unreviewed.invalid'}):
                with self.assertRaises(ValueError): transport.anonymous(IMAGE, Path(directory))
            with patch.dict(transport.os.environ, {'DOCKER_HOST': 'unix:///var/run/docker.sock'}):
                with patch.object(transport.subprocess, 'run', return_value=subprocess.CompletedProcess([], 1, b'', b'unavailable')):
                    with self.assertRaises(ValueError): transport.anonymous(IMAGE, Path(directory))
