"""Exercise GitHub source identity without treating a PR as an accepted release."""

import hashlib
import io
import json
import os
import importlib.util
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location('verify_source', ROOT / 'tooling/verify_source.py')
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)


class SourceVerificationTests(unittest.TestCase):
    def setUp(self):
        artifacts = ROOT.parent / 'artifacts/v1/source-verification'
        artifacts.mkdir(parents=True, exist_ok=True)
        self.temporary = tempfile.TemporaryDirectory(dir=artifacts)
        self.addCleanup(self.temporary.cleanup)
        self.source = Path(self.temporary.name) / 'source'
        self.source.mkdir()
        (self.source / 'example.txt').write_bytes(b'accepted\n')
        blob = hashlib.sha1(b'blob 9\0accepted\n').hexdigest()
        self.tree = {'truncated': False, 'tree': [{
            'path': MODULE.PREFIX + 'example.txt', 'type': 'blob',
            'mode': '100644', 'sha': blob,
        }]}
        self.commit = 'a' * 40
        self.pull = {'state': 'open', 'head': {'sha': self.commit,
                    'repo': {'full_name': MODULE.REPOSITORY}}}

    def test_public_github_lookup_needs_no_cli_or_token(self):
        class Response(io.BytesIO):
            def __enter__(self):
                return self

            def __exit__(self, *args):
                self.close()

        class Opener:
            def open(self, request, timeout):
                self.assertion(request, timeout)
                return Response(json.dumps({'sha': 'accepted'}).encode())

        opener = Opener()
        def check_request(request, timeout):
            self.assertEqual(request.full_url, 'https://api.github.com/repos/bijux/bijux-ui')
            self.assertIsNone(request.get_header('Authorization'))
            self.assertEqual(timeout, 30)
        opener.assertion = check_request
        with patch.dict(os.environ, {}, clear=True), patch.object(MODULE.urllib.request, 'build_opener', return_value=opener):
            self.assertEqual(MODULE.github('repos/bijux/bijux-ui'), {'sha': 'accepted'})

    def test_candidate_is_bound_to_open_pull_head_and_tree(self):
        with patch.object(MODULE, 'github', side_effect=[self.pull, self.tree, self.pull]):
            result = MODULE.verify(self.source, self.commit, 89)
        self.assertEqual(result['scope'], 'pull-request-candidate')
        self.assertEqual(result['files'], 1)

    def test_main_history_source_is_verified_separately(self):
        comparison = {'merge_base_commit': {'sha': self.commit}}
        with patch.object(MODULE, 'github', side_effect=[comparison, self.tree, comparison]):
            result = MODULE.verify(self.source, self.commit)
        self.assertEqual(result['scope'], 'main-history')

    def test_changed_and_extra_files_are_rejected(self):
        (self.source / 'example.txt').write_bytes(b'changed\n')
        with self.assertRaisesRegex(ValueError, 'does not match'):
            MODULE.verify_tree(self.source, self.tree)
        (self.source / 'example.txt').write_bytes(b'accepted\n')
        (self.source / 'extra.txt').write_text('extra')
        with self.assertRaisesRegex(ValueError, 'does not match'):
            MODULE.verify_tree(self.source, self.tree)

    def test_symbolic_link_and_changed_executable_mode_are_rejected(self):
        source = self.source / 'example.txt'
        source.chmod(0o755)
        with self.assertRaisesRegex(ValueError, 'does not match'):
            MODULE.verify_tree(self.source, self.tree)
        source.unlink()
        outside = Path(self.temporary.name) / 'outside'
        outside.write_bytes(b'accepted\n')
        source.symlink_to(outside)
        with self.assertRaisesRegex(ValueError, 'symbolic link'):
            MODULE.verify_tree(self.source, self.tree)

    def test_truncated_tree_and_unmerged_main_commit_are_rejected(self):
        with self.assertRaisesRegex(ValueError, 'complete GitHub tree'):
            MODULE.verify_tree(self.source, {'truncated': True, 'tree': []})
        with patch.object(MODULE, 'github', return_value={'merge_base_commit': {'sha': 'b' * 40}}):
            with self.assertRaisesRegex(ValueError, 'not an ancestor'):
                MODULE.verify(self.source, self.commit)

    def test_wrong_repository_or_closed_pull_cannot_authorize_candidate(self):
        for pull in (
            {'state': 'closed', 'head': self.pull['head']},
            {'state': 'open', 'head': {'sha': self.commit, 'repo': {'full_name': 'other/repository'}}},
        ):
            with self.subTest(pull=pull), patch.object(MODULE, 'github', return_value=pull):
                with self.assertRaisesRegex(ValueError, 'does not match'):
                    MODULE.verify(self.source, self.commit, 89)

    def test_untrusted_git_entries_are_rejected(self):
        for entry in (
            {'path': MODULE.PREFIX + '../outside', 'type': 'blob', 'mode': '100644', 'sha': 'a' * 40},
            {'path': MODULE.PREFIX + 'link', 'type': 'blob', 'mode': '120000', 'sha': 'a' * 40},
        ):
            with self.subTest(entry=entry):
                with self.assertRaisesRegex(ValueError, 'unsupported entry'):
                    MODULE.verify_tree(self.source, {'truncated': False, 'tree': [entry]})

    def test_pull_head_change_during_verification_is_rejected(self):
        changed = {'state': 'open', 'head': {'sha': 'b' * 40,
                   'repo': {'full_name': MODULE.REPOSITORY}}}
        with patch.object(MODULE, 'github', side_effect=[self.pull, self.tree, changed]):
            with self.assertRaisesRegex(ValueError, 'changed during'):
                MODULE.verify(self.source, self.commit, 89)


if __name__ == '__main__':
    unittest.main()
