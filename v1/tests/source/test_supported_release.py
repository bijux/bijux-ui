"""Verify signed support records before accepting a published image."""
import hashlib
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

from v1.tooling.distribution import publish_support, supported

SOURCE = 'a' * 40
IMAGE = 'ghcr.io/bijux/bijux-ui@sha256:' + 'b' * 64


class SupportedReleaseTests(unittest.TestCase):
    def setUp(self):
        parent = Path(__file__).resolve().parents[3] / 'artifacts/v1/supported-release-tests'
        parent.mkdir(parents=True, exist_ok=True)
        self.temporary = tempfile.TemporaryDirectory(dir=parent)
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.value = {'schema': 1, 'line': 'mkdocs', 'qualification': 'supported', 'production_qualified': True,
                      'platform': 'linux/amd64', 'support_owner': 'bijux', 'source': SOURCE, 'image': IMAGE,
                      'run': 7, 'attempt': 1, 'support_attempt': 2, 'support_until': '2028-01-02',
                      'recovery': {'source': 'c' * 40}, 'expectation': {'source': SOURCE}}
        self.data = (json.dumps(self.value) + '\n').encode()
        self.digest = hashlib.sha256(self.data).hexdigest()

    def test_release_requires_exact_asset_digest_tag_and_attested_support_attempt(self):
        metadata = {'tag_name': 'mkdocs-v1', 'draft': False, 'prerelease': False,
                    'assets': [{'name': 'support.json', 'digest': 'sha256:' + self.digest}]}
        statement = [{'verificationResult': {'signature': {'certificate': {'runInvocationURI':
            'https://github.com/bijux/bijux-ui/actions/runs/7/attempts/2'}}, 'statement': {
                'predicateType': 'https://slsa.dev/provenance/v1', 'subject': [{'digest': {'sha256': self.digest}}]}}}]
        def execute(command, **kwargs):
            if command[:3] == ['gh', 'release', 'download']:
                (Path(command[command.index('--dir') + 1]) / 'support.json').write_bytes(self.data)
                return subprocess.CompletedProcess(command, 0, b'', b'')
            if command[:3] == ['gh', 'attestation', 'verify']:
                return subprocess.CompletedProcess(command, 0, json.dumps(statement).encode(), b'')
            value = {'object': {'type': 'commit', 'sha': SOURCE}} if '/git/ref/' in command[-1] else metadata
            return subprocess.CompletedProcess(command, 0, json.dumps(value).encode(), b'')
        with patch.object(supported.subprocess, 'run', side_effect=execute), patch.object(supported.contracts, 'not_revoked'):
            self.assertEqual(supported.releases()[0]['image'], IMAGE)
            metadata['assets'][0]['digest'] = 'sha256:' + '0' * 64
            with self.assertRaises(ValueError): supported.releases()
            metadata['assets'][0]['digest'] = 'sha256:' + self.digest
            statement[0]['verificationResult']['signature']['certificate']['runInvocationURI'] += '0'
            with self.assertRaises(ValueError): supported.releases()

    def test_missing_release_is_distinct_from_inaccessible_release_metadata(self):
        with patch.object(supported.subprocess, 'run', return_value=subprocess.CompletedProcess([], 1, b'', b'HTTP 404')):
            self.assertEqual(supported.releases(), [])
        with patch.object(supported.subprocess, 'run', return_value=subprocess.CompletedProcess([], 1, b'', b'HTTP 403')):
            with self.assertRaises(ValueError): supported.releases()

    def test_publication_is_idempotent_only_for_the_same_signed_record(self):
        record = self.root / 'support.json'
        record.write_bytes(self.data)
        row = {'image': IMAGE, 'source': SOURCE, 'run': 7, 'attempt': 1}
        metadata = {'draft': False, 'assets': [{'name': 'support.json', 'digest': 'sha256:' + self.digest}]}
        with patch.object(publish_support.release, 'native_attempt', return_value=(7, 3)), \
             patch.object(publish_support.supported, 'releases', return_value=[row]), \
             patch.object(publish_support.subprocess, 'run', side_effect=lambda command, **kwargs:
                          subprocess.CompletedProcess(command, 0, json.dumps(metadata).encode(), b'')) as command:
            self.assertEqual(publish_support.publish(SOURCE, record, self.digest)['validation'], 'passed')
            self.assertEqual(command.call_count, 1)
            metadata['assets'][0]['digest'] = 'sha256:' + '0' * 64
            with self.assertRaises(ValueError): publish_support.publish(SOURCE, record, self.digest)

    def test_first_publication_requires_signed_exact_record_and_reads_it_back(self):
        record = self.root / 'support.json'
        record.write_bytes(self.data)
        row = {'image': IMAGE, 'source': SOURCE, 'run': 7, 'attempt': 1}
        signature = [{'verificationResult': {'signature': {'certificate': {'runInvocationURI':
            'https://github.com/bijux/bijux-ui/actions/runs/7/attempts/2'}}}}]
        body = 'Supported MkDocs v1 image: `' + IMAGE + '`.\n\nSigned support record SHA-256: `' + self.digest + '`.\n'
        draft = {'draft': True, 'target_commitish': SOURCE, 'body': body,
                 'assets': [{'name': 'support.json', 'digest': 'sha256:' + self.digest}]}
        commands = []
        def execute(command, **kwargs):
            commands.append(command)
            if command[:2] == ['gh', 'api']:
                return subprocess.CompletedProcess(command, 1, b'', b'HTTP 404')
            return subprocess.CompletedProcess(command, 0, json.dumps(signature).encode(), b'')
        with patch.object(publish_support.release, 'native_attempt', return_value=(7, 2)), \
             patch.object(publish_support.catalogue, 'first_release'), patch.object(publish_support.release, 'authorize'), \
             patch.object(publish_support.contracts, 'not_revoked'), \
             patch.object(publish_support.supported, 'releases', return_value=[row]), \
             patch.object(publish_support.admission, 'read', return_value=draft), \
             patch.object(publish_support.subprocess, 'run', side_effect=execute):
            self.assertEqual(publish_support.publish(SOURCE, record, self.digest)['validation'], 'passed')
        creation = next(command for command in commands if command[:3] == ['gh', 'release', 'create'])
        self.assertIn('--draft', creation)
        self.assertIn(SOURCE, creation)
        self.assertTrue(any(command[:3] == ['gh', 'release', 'edit'] and '--draft=false' in command for command in commands))

    def test_interrupted_matching_draft_can_resume_without_replacing_assets(self):
        record = self.root / 'support.json'
        record.write_bytes(self.data)
        row = {'image': IMAGE, 'source': SOURCE, 'run': 7, 'attempt': 1}
        body = 'Supported MkDocs v1 image: `' + IMAGE + '`.\n\nSigned support record SHA-256: `' + self.digest + '`.\n'
        draft = {'tag_name': 'mkdocs-v1', 'draft': True, 'target_commitish': SOURCE, 'body': body, 'assets': []}
        completed = {**draft, 'assets': [{'name': 'support.json', 'digest': 'sha256:' + self.digest}]}
        signature = [{'verificationResult': {'signature': {'certificate': {'runInvocationURI':
            'https://github.com/bijux/bijux-ui/actions/runs/7/attempts/2'}}}}]
        commands = []
        def execute(command, **kwargs):
            commands.append(command)
            if command[:2] == ['gh', 'api']:
                if '/git/ref/' in command[-1]: return subprocess.CompletedProcess(command, 1, b'', b'HTTP 404')
                return subprocess.CompletedProcess(command, 0, json.dumps(draft).encode(), b'')
            return subprocess.CompletedProcess(command, 0, json.dumps(signature).encode(), b'')
        with patch.object(publish_support.release, 'native_attempt', return_value=(7, 3)), \
             patch.object(publish_support.catalogue, 'first_release_history'), patch.object(publish_support.release, 'authorize'), \
             patch.object(publish_support.contracts, 'not_revoked'), patch.object(publish_support.supported, 'releases', return_value=[row]), \
             patch.object(publish_support.admission, 'read', return_value=completed), \
             patch.object(publish_support.subprocess, 'run', side_effect=execute):
            self.assertEqual(publish_support.publish(SOURCE, record, self.digest)['validation'], 'passed')
        upload = next(command for command in commands if command[:3] == ['gh', 'release', 'upload'])
        self.assertNotIn('--clobber', upload)
        self.assertFalse(any(command[:3] == ['gh', 'release', 'create'] for command in commands))


if __name__ == '__main__':
    unittest.main()
