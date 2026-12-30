"""Exercise browser evidence against real Git roots and shared inputs."""
from __future__ import annotations

import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest
from unittest import mock

REPOSITORY = Path(__file__).resolve().parents[3]
EXECUTION = Path('v1/tests/bijux-docs/execution')
REPORTING = Path('v1/tests/bijux-docs/reporting/identity.js')
FILES = (
    EXECUTION / 'source_identity.py', EXECUTION / 'browser_roles.py', EXECUTION / 'persisted_reader.py',
    EXECUTION / 'browser_gate.py', EXECUTION / 'costs/observations.py',
    EXECUTION / 'workflow_collection.py', EXECUTION / 'workflow_lineage.py',
    EXECUTION / 'workflow_artifacts.py', EXECUTION / 'workflow_jobs.py',
    EXECUTION / 'browser_partitions.py', EXECUTION / 'browser_partitions.json',
    EXECUTION / 'browser_ownership/batches.py', EXECUTION / 'browser_ownership/registry.json',
    REPORTING, Path('v1/tests/bijux-docs/package.json'), Path('v1/tests/bijux-docs/package-lock.json'),
)


class BrowserSourceIdentityTests(unittest.TestCase):
    def setUp(self):
        parent = REPOSITORY / 'artifacts/v1/browser-source-identity-tests'
        parent.mkdir(parents=True, exist_ok=True)
        self.directory = tempfile.TemporaryDirectory(prefix='checkout with spaces ', dir=parent)
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name) / 'arbitrary checkout'
        self.root.mkdir()
        (self.root / '.gitignore').write_text('artifacts/\nnode_modules/\n')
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

    def test_registry_uses_ui_roles_and_preserves_batched_logical_groups(self):
        collection = self.module('workflow_collection')
        roles = collection.registry()
        self.assertEqual(collection.ROLES.WORKFLOW, '.github/workflows/mkdocs-browser.yml')
        self.assertTrue(all(item['job_name'].startswith('mkdocs / ') for item in roles.values()))
        browser = roles['browser-navigation-links-chromium']
        self.assertEqual(browser['job_name'], 'mkdocs / navigation navigation-links / chromium')
        self.assertEqual(browser['groups'], ['navigation-destinations', 'links'])
        historical = collection.registry(historical=True)
        self.assertEqual(historical['browser-navigation-links-chromium']['job_name'],
                         'std / navigation navigation-links / chromium')
        self.assertEqual(set(roles), set(historical))

    def test_browser_runtime_uses_owned_artifacts_without_source_links(self):
        gate = self.module('browser_gate')
        self.assertEqual(gate.ARTIFACTS, self.root / 'artifacts/v1/bijux-docs')
        package = gate.ARTIFACTS / 'node-runtime/node_modules/@playwright/test'
        package.mkdir(parents=True)
        (package / 'index.js').write_text('module.exports = {};')
        competing = self.root / 'node_modules/@playwright/test'
        competing.mkdir(parents=True)
        (competing / 'index.js').write_text('throw new Error("wrong runtime");')
        with mock.patch.object(gate.subprocess, 'run') as install:
            gate.install_browser_runtime()
        install.assert_called_once()
        self.assertFalse((self.root / 'v1/tests/bijux-docs/node_modules').exists())
        self.assertEqual((gate.SOURCE_VIEW / 'v1').resolve(), self.root / 'v1')
        env = gate.environment('navigation', gate.ARTIFACTS / 'reader')
        self.assertEqual(env['NODE_PATH'], str(gate.ARTIFACTS / 'node-runtime/node_modules'))
        program = 'const m=require("module");console.log(m.createRequire(process.argv[1]).resolve("@playwright/test"))'
        config = gate.VIEW_TESTS / 'playwright.config.js'
        resolved = subprocess.check_output(['node', '-e', program, str(config)],
                                           env={**os.environ, **env}, text=True).strip()
        self.assertEqual(Path(resolved).resolve(), package / 'index.js')
        reporter = gate.SOURCE_VIEW / 'v1/tests/bijux-docs/reporting/identity.js'
        script = 'process.stdout.write(JSON.stringify(require(process.argv[1]).sourceIdentity()))'
        identity = json.loads(subprocess.check_output(['node', '-e', script, str(reporter)],
                                                      env={**os.environ, **env}, text=True))
        self.assertEqual(identity, self.module('source_identity').current())

    def test_browser_runtime_preserves_unowned_source_dependencies(self):
        gate = self.module('browser_gate')
        (gate.ARTIFACTS / 'node-runtime/node_modules').mkdir(parents=True)
        dependency = self.root / 'v1/tests/bijux-docs/node_modules'
        dependency.mkdir()
        (dependency / 'keep').write_text('owned by caller')
        with mock.patch.object(gate.subprocess, 'run'):
            with self.assertRaisesRegex(ValueError, 'Preserve existing source dependencies'):
                gate.install_browser_runtime()
        self.assertEqual((dependency / 'keep').read_text(), 'owned by caller')


if __name__ == '__main__':
    unittest.main()
