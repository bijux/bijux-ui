"""Exercise UI source checkpoints with real local Git objects and pins."""
import copy
import importlib.util
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import types
import unittest
from unittest.mock import patch

V1 = Path(__file__).resolve().parents[2]


def git(root, *args):
    return subprocess.check_output(['git', '-C', str(root), *args], text=True).strip()


def init(root):
    root.mkdir(parents=True, exist_ok=True)
    subprocess.run(['git', 'init', '-q', str(root)], check=True)
    subprocess.run(['git', '-C', str(root), 'config', 'user.email', 'fixture@bijux.invalid'], check=True)
    subprocess.run(['git', '-C', str(root), 'config', 'user.name', 'Bijux fixture'], check=True)


class UiCheckpointTests(unittest.TestCase):
    def setUp(self):
        artifacts = V1.parent / 'artifacts/v1/publication-ui-authority'
        artifacts.mkdir(parents=True, exist_ok=True)
        temporary = tempfile.TemporaryDirectory(dir=artifacts)
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name) / 'consumer'
        init(self.root)
        (self.root / '.gitignore').write_text('artifacts/\n')
        (self.root / 'mkdocs.yml').write_text('site_name: fixture\n')
        self.ui = self.root / 'artifacts/ui'
        init(self.ui)
        source = self.ui / 'v1/shared/bijux-docs'
        source.parent.mkdir(parents=True)
        shutil.copytree(V1 / 'shared/bijux-docs', source)
        git(self.ui, 'add', 'v1')
        git(self.ui, 'commit', '-qm', 'test(mkdocs): record fixture renderer')
        git(self.ui, 'remote', 'add', 'origin', 'https://github.com/bijux/bijux-ui.git')
        self.ui_sha = git(self.ui, 'rev-parse', 'HEAD')
        pin = self.root / '.github/standards/bijux-ui.sha'
        pin.parent.mkdir(parents=True)
        pin.write_text(self.ui_sha + '\n')
        git(self.root, 'add', '.gitignore', 'mkdocs.yml', '.github/standards/bijux-ui.sha')
        git(self.root, 'commit', '-qm', 'test(mkdocs): select fixture renderer')
        self.consumer_sha = git(self.root, 'rev-parse', 'HEAD')
        spec = importlib.util.spec_from_file_location('fixture_ui_identity', source / 'security/build_identity.py')
        self.identity = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.identity)
        original_git = self.identity.git
        def local_fetch(root, *args):
            if args[:1] == ('fetch',):
                # Exercise FETCH_HEAD and actual Git contents without using a network fixture.
                return original_git(root, 'fetch', '--quiet', '.', args[-1])
            return original_git(root, *args)
        self.fetch = patch.object(self.identity, 'git', side_effect=local_fetch)
        self.fetch.start()
        self.addCleanup(self.fetch.stop)
        self.environment = patch.dict(os.environ, {'BIJUX_STD_LOCAL_VERIFY': '0', 'BIJUX_STD_ALLOW_LOCAL_SOURCE': '0'})
        self.environment.start()
        self.addCleanup(self.environment.stop)

    def checkpoint(self):
        return self.identity.source_checkpoint(self.root, self.consumer_sha, 'artifacts/ui',
            'https://bijux.io/example/', 'artifacts/site', 'build', 'verify', standard_pin='ui')

    def test_ui_source_roundtrip_and_wrong_source_controls(self):
        record = self.checkpoint()
        self.assertEqual(record['standard']['sha'], self.ui_sha)
        self.assertEqual(record['shared_root'], 'artifacts/ui/v1/shared/bijux-docs')
        self.assertEqual(record['standard_pin']['selector'], 'ui')
        self.identity.verify_source(self.root, record)
        altered = copy.deepcopy(record)
        altered['shared_root'] = '.bijux/shared/bijux-docs'
        with self.assertRaisesRegex(ValueError, 'unexpected shared source'):
            self.identity.verify_source(self.root, altered)
        git(self.ui, 'remote', 'set-url', 'origin', 'https://example.com/other.git')
        with self.assertRaisesRegex(ValueError, 'official GitHub origin'):
            self.identity.verify_source(self.root, record)

    def test_legacy_std_checkpoint_still_roundtrips(self):
        std = self.root / 'artifacts/std'
        init(std)
        standard_doc = std / 'shared/bijux-docs/config.json'
        standard_doc.parent.mkdir(parents=True)
        standard_doc.write_text('{"legacy": true}\n')
        git(std, 'add', 'shared')
        git(std, 'commit', '-qm', 'test(mkdocs): record legacy renderer')
        git(std, 'remote', 'add', 'origin', 'https://github.com/bijux/bijux-std.git')
        std_sha = git(std, 'rev-parse', 'HEAD')
        consumed = self.root / '.bijux/shared/bijux-docs/config.json'
        consumed.parent.mkdir(parents=True)
        consumed.write_bytes(standard_doc.read_bytes())
        pin = self.root / '.github/standards/bijux-docs.sha'
        pin.write_text(std_sha + '\n')
        git(self.root, 'add', '.bijux/shared/bijux-docs/config.json', '.github/standards/bijux-docs.sha')
        git(self.root, 'commit', '-qm', 'test(mkdocs): select legacy renderer')
        source_sha = git(self.root, 'rev-parse', 'HEAD')
        record = self.identity.source_checkpoint(self.root, source_sha, 'artifacts/std',
            'https://bijux.io/example/', 'artifacts/site', 'build', 'verify', standard_pin='publication')
        self.assertEqual(record['standard']['sha'], std_sha)
        self.assertEqual(record['shared_root'], '.bijux/shared/bijux-docs')
        self.identity.verify_source(self.root, record)

    def test_capture_builder_selects_ui_pin_and_refuses_another_root(self):
        spec = importlib.util.spec_from_file_location('fixture_publication_builder',
            self.ui / 'v1/shared/bijux-docs/tooling/security/publication_builder.py')
        builder = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(builder)
        options = types.SimpleNamespace(standard_root=None, config='mkdocs.yml', site_dir='artifacts/site',
            site_url='https://bijux.io/example/', build_command='build', verify_command='verify', source_recipe=None)
        previous = Path.cwd()
        os.chdir(self.root)
        self.addCleanup(os.chdir, previous)
        with patch.dict(os.environ, {'BIJUX_UI_ROOT': str(self.ui), 'BIJUX_UI_REF': self.ui_sha}):
            command = builder.arguments('capture', options, self.consumer_sha)
            self.assertEqual(command[command.index('--standard-pin') + 1], 'ui')
            self.assertEqual(command[command.index('--standard-root') + 1], 'artifacts/ui')
            options.standard_root = str(self.root / 'artifacts/other')
            with self.assertRaisesRegex(ValueError, 'exact source checkout'):
                builder.arguments('capture', options, self.consumer_sha)
        with patch.dict(os.environ, {'BIJUX_UI_ROOT': str(self.ui), 'BIJUX_UI_REF': '0' * 40}):
            options.standard_root = None
            with self.assertRaisesRegex(ValueError, 'pin differs'):
                builder.arguments('capture', options, self.consumer_sha)

    def test_offline_projection_cannot_authorize_publication(self):
        record = self.checkpoint()
        with patch.dict(os.environ, {'BIJUX_UI_OFFLINE': '1'}):
            with self.assertRaisesRegex(ValueError, 'requires online source verification'):
                self.checkpoint()
            with self.assertRaisesRegex(ValueError, 'requires online source verification'):
                self.identity.verify_source(self.root, record)

    def test_dirty_ui_source_is_refused(self):
        record = self.checkpoint()
        (self.ui / 'v1/shared/bijux-docs/config/hub-links.json').write_text('[]\n')
        with self.assertRaisesRegex(ValueError, 'dirty'):
            self.identity.verify_source(self.root, record)

    def test_unpinned_consumer_source_is_refused(self):
        pin = self.root / '.github/standards/bijux-ui.sha'
        pin.write_text('0' * 40 + '\n')
        with self.assertRaisesRegex(ValueError, 'dirty'):
            self.checkpoint()


if __name__ == '__main__':
    unittest.main()
