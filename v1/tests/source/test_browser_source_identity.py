"""Exercise browser evidence against real Git roots and shared inputs."""
from __future__ import annotations

import importlib.util
import json
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

REPOSITORY = Path(__file__).resolve().parents[3]
EXECUTION = Path('v1/tests/bijux-docs/execution')
REPORTING = Path('v1/tests/bijux-docs/reporting/identity.js')
FILES = (
    EXECUTION / 'source_identity.py', EXECUTION / 'persisted_reader.py',
    EXECUTION / 'workflow_collection.py', EXECUTION / 'workflow_lineage.py',
    EXECUTION / 'workflow_artifacts.py', EXECUTION / 'workflow_jobs.py',
    EXECUTION / 'browser_partitions.py', EXECUTION / 'browser_partitions.json',
    EXECUTION / 'browser_ownership/batches.py', EXECUTION / 'browser_ownership/registry.json',
    REPORTING,
)


class BrowserSourceIdentityTests(unittest.TestCase):
    def setUp(self):
        parent = REPOSITORY / 'artifacts/v1/browser-source-identity-tests'
        parent.mkdir(parents=True, exist_ok=True)
        self.directory = tempfile.TemporaryDirectory(prefix='checkout with spaces ', dir=parent)
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name) / 'arbitrary checkout'
        self.root.mkdir()
        for relative in FILES:
            target = self.root / relative
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(REPOSITORY / relative, target)
        for relative in ('.github/workflows/mkdocs-unit.yml', 'tooling/verification-plan.ts'):
            target = self.root / relative
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text('first source\n')
        self.git('init', '-q')
        self.git('config', 'user.name', 'Bijux fixture')
        self.git('config', 'user.email', 'fixture@bijux.invalid')
        self.git('add', '--', '.')
        self.git('commit', '-qm', 'test(mkdocs): retain source identity fixture')

    def git(self, *args):
        return subprocess.check_output(['git', *args], cwd=self.root, text=True).strip()

    def module(self, name):
        path = self.root / EXECUTION / (name + '.py')
        spec = importlib.util.spec_from_file_location('identity_test_' + name, path)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        return module

    def node_identity(self):
        script = 'process.stdout.write(JSON.stringify(require(process.argv[1]).sourceIdentity()))'
        return json.loads(subprocess.check_output(['node', '-e', script, str(self.root / REPORTING)], text=True))

    def test_browser_collectors_agree_on_the_actual_repository_and_shared_inputs(self):
        expected = self.module('source_identity').current()
        self.assertEqual(expected, self.module('persisted_reader').current_source_identity())
        self.assertEqual(expected, self.node_identity())
        self.assertEqual(expected['head'], self.git('rev-parse', 'HEAD'))
        self.assertIn('.github/workflows/mkdocs-unit.yml', expected['files'])
        self.assertIn('tooling/verification-plan.ts', expected['files'])
        self.assertEqual(self.module('workflow_collection').checkout_state()['checkout_sha'], expected['head'])

    def test_shared_input_changes_are_bound_and_dirty_collection_is_rejected(self):
        original = self.module('source_identity').current()
        (self.root / 'tooling/verification-plan.ts').write_text('changed source\n')
        changed = self.module('source_identity').current()
        self.assertEqual(original['head'], changed['head'])
        self.assertNotEqual(original['tree_sha256'], changed['tree_sha256'])
        self.assertEqual(changed, self.node_identity())
        with self.assertRaisesRegex(ValueError, 'dirty'):
            self.module('workflow_collection').checkout_state()

    def test_archive_without_its_own_git_root_keeps_file_identity(self):
        archive = self.root / 'artifacts/standalone/v1'
        target = archive / 'tests/bijux-docs/reporting/identity.js'
        target.parent.mkdir(parents=True)
        shutil.copy2(self.root / REPORTING, target)
        (archive / 'fixture.txt').write_text('retained fixture\n')
        script = 'process.stdout.write(JSON.stringify(require(process.argv[1]).sourceIdentity()))'
        identity = json.loads(subprocess.check_output(['node', '-e', script, str(target)], text=True))
        self.assertIsNone(identity['head'])
        self.assertIn('fixture.txt', identity['files'])


if __name__ == '__main__':
    unittest.main()
