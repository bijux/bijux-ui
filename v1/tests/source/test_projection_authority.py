"""Check UI projection ownership against actual Git source objects."""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

V1 = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location('project_docs', V1 / 'shared/bijux-docs/tooling/scripts/project_bijux_docs.py')
PROJECT = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(PROJECT)


def git(root, *args):
    return subprocess.check_output(['git', '-C', str(root), *args], text=True).strip()


class ProjectionAuthorityTests(unittest.TestCase):
    def setUp(self):
        artifacts = V1.parent / 'artifacts/v1/projection-authority'
        artifacts.mkdir(parents=True, exist_ok=True)
        self.directory = tempfile.TemporaryDirectory(dir=artifacts)
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name)
        self.std = self.repository('std', PROJECT.STD_ORIGINS[0])
        self.ui = self.repository('ui', PROJECT.UI_ORIGINS[0])
        self.consumer = self.root / 'consumer'
        self.consumer.mkdir()
        self.std_doc = self.std / 'shared/bijux-docs/styles/extra.css'
        self.std_make = self.std / 'shared/bijux-makes-py/root/docs.mk'
        self.ui_doc = self.ui / 'v1/shared/bijux-docs/styles/extra.css'
        for path, data in ((self.std_doc, b'old styles'), (self.std_make, b'owned make'), (self.ui_doc, b'new styles')):
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(data)
        self.old_sha = self.commit(self.std)
        self.ui_sha = self.commit(self.ui)
        self.context = {'mode': 'accepted-github', 'sha': self.ui_sha,
                        'origin': PROJECT.UI_ORIGINS[0], 'authority': str(self.ui)}
        self.env = {'BIJUX_STD_ROOT': str(self.std), 'BIJUX_UI_ROOT': str(self.ui),
                    'BIJUX_UI_REF': self.ui_sha}

    def repository(self, name, origin):
        root = self.root / name
        root.mkdir()
        subprocess.run(['git', 'init', '-q', str(root)], check=True)
        subprocess.run(['git', '-C', str(root), 'config', 'user.email', 'fixture@bijux.invalid'], check=True)
        subprocess.run(['git', '-C', str(root), 'config', 'user.name', 'Bijux fixture'], check=True)
        subprocess.run(['git', '-C', str(root), 'remote', 'add', 'origin', origin], check=True)
        return root

    def commit(self, root):
        subprocess.run(['git', '-C', str(root), 'add', 'shared' if root == self.std else 'v1'], check=True)
        subprocess.run(['git', '-C', str(root), 'commit', '-qm', 'test(docs): record source'], check=True)
        return git(root, 'rev-parse', 'HEAD')

    def test_transition_checks_old_std_bytes_and_preserves_std_make(self):
        asset = self.consumer / 'docs/assets/styles/extra.css'
        make = self.consumer / 'makes/bijux-py/root/docs.mk'
        for path, data in ((asset, b'old styles'), (make, b'owned make')):
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(data)
        files = {}
        for destination, source, data in ((asset, 'bijux-docs/styles/extra.css', b'old styles'),
                                          (make, 'bijux-makes-py/root/docs.mk', b'owned make')):
            files[destination.relative_to(self.consumer).as_posix()] = {
                'source': source, 'sha256': hashlib.sha256(data).hexdigest()}
        metadata = self.consumer / PROJECT.OWNERSHIP
        metadata.parent.mkdir(parents=True)
        metadata.write_text(json.dumps({'schema': 1, 'source': {'mode': 'accepted-github',
            'sha': self.old_sha, 'origin': PROJECT.STD_ORIGINS[0]}, 'files': files}))
        # The same GitHub repository can be fetched using either official transport.
        subprocess.run(['git', '-C', str(self.std), 'remote', 'set-url', 'origin', PROJECT.STD_ORIGINS[1]], check=True)
        with patch.dict(os.environ, self.env):
            _, desired, retired = PROJECT.ownership_plan(self.consumer, self.ui_doc.parents[1],
                                                           [(self.ui_doc, asset)], self.context)
            self.assertNotIn(make, retired)
            self.assertEqual(make.read_bytes(), b'owned make')
            self.assertEqual(json.loads(desired)['source']['sha'], self.ui_sha)
            files['docs/assets/styles/extra.css']['sha256'] = '0' * 64
            metadata.write_text(json.dumps({'schema': 1, 'source': {'mode': 'accepted-github',
                'sha': self.old_sha, 'origin': PROJECT.STD_ORIGINS[0]}, 'files': files}))
            with self.assertRaisesRegex(RuntimeError, 'actual prior accepted source'):
                PROJECT.ownership_plan(self.consumer, self.ui_doc.parents[1], [(self.ui_doc, asset)], self.context)

    def test_wrong_ui_pin_and_wrong_origin_are_refused(self):
        env = {**self.env, 'BIJUX_DOCS_SOURCE_MODE': 'accepted-github',
               'BIJUX_DOCS_SOURCE_SHA': self.ui_sha, 'BIJUX_DOCS_SOURCE_ORIGIN': PROJECT.UI_ORIGINS[0]}
        with patch.dict(os.environ, {**env, 'BIJUX_UI_REF': '0' * 40}):
            with self.assertRaisesRegex(RuntimeError, 'accepted source provenance'):
                PROJECT.source_context()
        subprocess.run(['git', '-C', str(self.ui), 'remote', 'set-url', 'origin', 'https://example.com/other.git'], check=True)
        with patch.dict(os.environ, env):
            with self.assertRaisesRegex(RuntimeError, 'origin differs'):
                PROJECT.published_bytes(self.context, self.ui_sha, 'bijux-docs/styles/extra.css')

    def test_offline_missing_prior_source_never_fetches(self):
        original_run = subprocess.run
        with patch.dict(os.environ, {**self.env, 'BIJUX_UI_OFFLINE': '1'}), \
                patch.object(PROJECT.subprocess, 'run', wraps=original_run) as run:
            with self.assertRaisesRegex(RuntimeError, 'offline fetch refused'):
                PROJECT.published_bytes(self.context, '0' * 40, 'bijux-docs/styles/extra.css')
            self.assertFalse(any('fetch' in call.args[0] for call in run.call_args_list))
            show = next(call for call in run.call_args_list if 'show' in call.args[0])
            self.assertEqual(show.kwargs['env']['GIT_NO_LAZY_FETCH'], '1')
            self.assertEqual(show.kwargs['env']['GIT_ALLOW_PROTOCOL'], '')

    def test_changed_ui_source_is_refused(self):
        asset = self.consumer / 'docs/assets/styles/extra.css'
        self.ui_doc.write_bytes(b'uncommitted change')
        with patch.dict(os.environ, self.env):
            with self.assertRaisesRegex(RuntimeError, 'differs from verified accepted source'):
                PROJECT.ownership_plan(self.consumer, self.ui_doc.parents[1], [(self.ui_doc, asset)], self.context)


if __name__ == '__main__':
    unittest.main()
