"""Verify an already materialized UI source without GitHub access."""
import importlib.util
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest
from unittest.mock import patch

V1 = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location('retained_source', V1 / 'tooling/verify_source.py')
VERIFIER = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(VERIFIER)


def git(root, *args):
    return subprocess.check_output(['git', '-C', str(root), *args], text=True).strip()


def initialize(root):
    root.mkdir(parents=True)
    subprocess.run(['git', 'init', '-q', str(root)], check=True)
    git(root, 'config', 'user.name', 'Bijux fixture')
    git(root, 'config', 'user.email', 'fixture@bijux.invalid')


class RetainedSourceTests(unittest.TestCase):
    def setUp(self):
        artifacts = V1.parent / 'artifacts/v1/retained-source'
        artifacts.mkdir(parents=True, exist_ok=True)
        temporary = tempfile.TemporaryDirectory(dir=artifacts)
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.ui = self.root / 'ui'
        initialize(self.ui)
        (self.ui / 'v1/shared').mkdir(parents=True)
        shutil.copytree(V1 / 'shared/bijux-docs', self.ui / 'v1/shared/bijux-docs')
        (self.ui / 'v1/tooling').mkdir()
        for name in ('sync_docs.sh', 'verify_source.py'):
            shutil.copy2(V1 / 'tooling' / name, self.ui / 'v1/tooling' / name)
        git(self.ui, 'add', 'v1')
        git(self.ui, 'commit', '-qm', 'test(mkdocs): retain fixture source')
        self.sha = git(self.ui, 'rev-parse', 'HEAD')
        git(self.ui, 'remote', 'add', 'origin', 'https://github.com/bijux/bijux-ui.git')
        git(self.ui, 'update-ref', 'refs/remotes/origin/main', self.sha)
        self.source = self.ui / 'v1/shared/bijux-docs'

    def test_retained_tree_is_checked_without_github_and_rejects_changes(self):
        original_run = subprocess.run
        with patch.object(VERIFIER, 'github', side_effect=AssertionError('network forbidden')), \
                patch.object(VERIFIER.subprocess, 'run', wraps=original_run) as calls:
            result = VERIFIER.verify_retained(self.source, self.ui, self.sha)
            self.assertTrue(all(call.kwargs['env']['GIT_NO_LAZY_FETCH'] == '1'
                                and call.kwargs['env']['GIT_ALLOW_PROTOCOL'] == ''
                                for call in calls.call_args_list))
            self.assertEqual(result['scope'], 'retained-main-history')
            self.assertEqual(result['main'], self.sha)
            self.assertGreater(result['files'], 100)
            (self.source / 'styles/extra.css').write_text('changed')
            with self.assertRaisesRegex(ValueError, 'does not match'):
                VERIFIER.verify_retained(self.source, self.ui, self.sha)

    def test_wrong_origin_or_unrelated_retained_main_is_refused(self):
        git(self.ui, 'remote', 'set-url', 'origin', 'https://example.com/other.git')
        with self.assertRaisesRegex(ValueError, 'another origin'):
            VERIFIER.verify_retained(self.source, self.ui, self.sha)
        git(self.ui, 'remote', 'set-url', 'origin', 'https://github.com/bijux/bijux-ui.git')
        tree = git(self.ui, 'rev-parse', 'HEAD^{tree}')
        unrelated = git(self.ui, 'commit-tree', tree, '-m', 'unrelated history')
        git(self.ui, 'update-ref', 'refs/remotes/origin/main', unrelated)
        with self.assertRaises(subprocess.CalledProcessError):
            VERIFIER.verify_retained(self.source, self.ui, self.sha)

    def test_github_checkout_origin_without_git_suffix_is_accepted(self):
        git(self.ui, 'remote', 'set-url', 'origin', 'https://github.com/bijux/bijux-ui')
        result = VERIFIER.verify_retained(self.source, self.ui, self.sha)
        self.assertEqual(result['main'], self.sha)

    def test_git_transport_deny_blocks_network_before_contact(self):
        environment = {**os.environ, 'GIT_ALLOW_PROTOCOL': '', 'GIT_TERMINAL_PROMPT': '0'}
        probe = subprocess.run(['git', 'ls-remote', 'https://example.invalid/unavailable.git'],
                               cwd=self.ui, env=environment, capture_output=True, text=True, timeout=5)
        self.assertNotEqual(probe.returncode, 0)
        self.assertIn("transport 'https' not allowed", probe.stderr)

    def test_external_object_stores_and_linked_worktrees_are_refused(self):
        alternate = self.ui / '.git/objects/info/alternates'
        alternate.parent.mkdir(parents=True, exist_ok=True)
        alternate.write_text(str(self.root / 'other-objects') + '\n')
        with self.assertRaisesRegex(ValueError, 'external Git object alternates'):
            VERIFIER.verify_retained(self.source, self.ui, self.sha)
        alternate.unlink()
        linked = self.root / 'linked'
        git(self.ui, 'worktree', 'add', '--detach', str(linked), self.sha)
        with self.assertRaisesRegex(ValueError, 'self-contained Git object store'):
            VERIFIER.verify_retained(linked / 'v1/shared/bijux-docs', linked, self.sha)

    def test_grafted_history_cannot_supply_retained_main(self):
        grafts = self.ui / '.git/info/grafts'
        grafts.parent.mkdir(parents=True, exist_ok=True)
        grafts.write_text(self.sha + '\n')
        with self.assertRaisesRegex(ValueError, 'cannot use Git grafts'):
            VERIFIER.verify_retained(self.source, self.ui, self.sha)

    def test_committed_consumer_can_project_and_recheck_with_network_disabled(self):
        consumer = self.root / 'consumer'
        initialize(consumer)
        (consumer / '.gitignore').write_text('artifacts/\n')
        (consumer / 'artifacts').mkdir()
        relocated = consumer / 'artifacts/ui'
        shutil.move(str(self.ui), relocated)
        self.ui = relocated
        pin = consumer / '.github/standards/bijux-ui.sha'
        pin.parent.mkdir(parents=True)
        pin.write_text(self.sha + '\n')
        (consumer / 'mkdocs.shared.yml').write_text('extra:\n  bijux:\n    repository: fixture\n    theme_key: bijux:theme\n')
        (consumer / 'mkdocs.yml').write_text('INHERIT: mkdocs.shared.yml\nextra:\n  bijux:\n    repository: fixture\nnav:\n  - Home: index.md\n')
        git(consumer, 'add', '.gitignore', '.github/standards/bijux-ui.sha', 'mkdocs.shared.yml', 'mkdocs.yml')
        git(consumer, 'commit', '-qm', 'test(docs): pin retained renderer')
        env = {**os.environ, 'BIJUX_UI_ROOT': str(self.ui), 'BIJUX_UI_REF': self.sha,
               'BIJUX_UI_OFFLINE': '1', 'PYTHONDONTWRITEBYTECODE': '1',
               'HTTP_PROXY': 'http://127.0.0.1:1', 'HTTPS_PROXY': 'http://127.0.0.1:1',
               'ALL_PROXY': 'http://127.0.0.1:1', 'NO_PROXY': ''}
        env.pop('GH_TOKEN', None)
        env.pop('GITHUB_TOKEN', None)
        command = ['bash', str(self.ui / 'v1/tooling/sync_docs.sh')]
        run = subprocess.run(command, cwd=consumer, env=env, capture_output=True, text=True)
        self.assertEqual(run.returncode, 0, run.stderr)
        self.assertIn('retained-main-history', run.stdout)
        git(consumer, 'add', '.bijux/docs-projection.json', 'docs', 'mkdocs.shared.yml', 'mkdocs.yml')
        git(consumer, 'commit', '-qm', 'test(docs): retain projection')
        checked = subprocess.run([*command, '--check'], cwd=consumer, env=env, capture_output=True, text=True)
        self.assertEqual(checked.returncode, 0, checked.stderr)
        self.assertEqual(git(consumer, 'status', '--porcelain'), '')
        pin.write_text('0' * 40 + '\n')
        refused = subprocess.run([*command, '--check'], cwd=consumer, env=env, capture_output=True, text=True)
        self.assertNotEqual(refused.returncode, 0)
        self.assertIn('committed consumer pin', refused.stderr)
        git(consumer, 'add', '.github/standards/bijux-ui.sha')
        pin.write_text(self.sha + '\n')
        staged = subprocess.run([*command, '--check'], cwd=consumer, env=env, capture_output=True, text=True)
        self.assertNotEqual(staged.returncode, 0)
        self.assertIn('staged or unstaged changes', staged.stderr)


if __name__ == '__main__':
    unittest.main()
