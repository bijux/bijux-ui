"""Exercise browser evidence against real Git roots and shared inputs."""
from __future__ import annotations

import importlib.util
from datetime import datetime, timedelta, timezone
import hashlib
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
    EXECUTION / 'browser_gate.py', EXECUTION / 'frontend_faults.py', EXECUTION / 'costs/observations.py',
    EXECUTION / 'publication_gate.py', EXECUTION / 'renderer_controls.py',
    EXECUTION / 'setup_runtime.py',
    EXECUTION / 'workflow_collection.py', EXECUTION / 'workflow_lineage.py',
    EXECUTION / 'workflow_artifacts.py', EXECUTION / 'workflow_jobs.py',
    EXECUTION / 'workflow_controllers.py', EXECUTION / 'ci_context.py',
    EXECUTION / 'browser_partitions.py', EXECUTION / 'browser_partitions.json',
    EXECUTION / 'browser_ownership/batches.py', EXECUTION / 'browser_ownership/registry.json',
    REPORTING, Path('v1/tests/bijux-docs/reporting/aggregate.py'),
    Path('v1/tests/bijux-docs/generated/source_ownership.py'),
    Path('v1/tests/bijux-docs/generated/build.py'),
    Path('v1/tests/bijux-docs/generated/requirements.lock.txt'),
    Path('v1/shared/bijux-docs/tooling/security/renderer_fingerprints.py'),
    Path('v1/shared/bijux-docs/tooling/security/runtime_fingerprints.py'),
    Path('v1/makes/bijux-docs.mk'), Path('.github/workflows/mkdocs-browser.yml'),
    Path('v1/tests/bijux-docs/package.json'), Path('v1/tests/bijux-docs/package-lock.json'),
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
        for relative in ('.github/workflows/mkdocs-unit.yml', 'tooling/verification-plan.ts',
                         'v1/shared/bijux-docs/fixture.css'):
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

    def test_collector_maps_only_owned_node_paths_without_a_source_view_symlink(self):
        controls = self.module('renderer_controls')
        source = self.root / 'v1/tests/bijux-docs/unit/example.test.js'
        source.parent.mkdir(parents=True, exist_ok=True)
        source.write_text('source-owned test\n')
        allowed = {str(source.resolve())}
        view = self.root / 'artifacts/v1/bijux-docs/source-view/v1'
        projected = view / 'tests/bijux-docs/unit/example.test.js'
        alias = self.root / 'foreign-alias.test.js'
        alias.symlink_to(source)
        self.assertFalse(view.exists())
        self.assertEqual(controls.current_node_file(str(source), allowed), source.resolve())
        self.assertEqual(controls.current_node_file(str(projected), allowed), source.resolve())
        for value in (str(view / 'tests/bijux-docs/unit/unowned.test.js'),
                      str(self.root / 'elsewhere/example.test.js'),
                      str(alias),
                      str(view / '../v1/tests/bijux-docs/unit/example.test.js'),
                      'tests/bijux-docs/unit/example.test.js'):
            with self.subTest(value=value), self.assertRaises(ValueError):
                controls.current_node_file(value, allowed)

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
        self.assertEqual(browser['artifact_prefix'], 'docs-browser-shard-navigation-links-chromium')
        self.assertEqual((roles['fault-public']['destination'], roles['fault-public']['subtree']),
                         ('frontend-faults', 'public'))
        self.assertEqual(str(Path(roles['fault-public']['destination']) / 'public/receipt.json'),
                         'frontend-faults/public/receipt.json')
        historical = collection.registry(historical=True)
        self.assertEqual(historical['browser-navigation-links-chromium']['job_name'],
                         'std / navigation navigation-links / chromium')
        self.assertEqual(historical['producer']['artifact_prefix'], 'docs-navigation-fixtures')
        self.assertEqual((historical['fault-public']['destination'], historical['fault-public']['subtree']),
                         ('frontend-faults/public', None))
        self.assertEqual(set(roles), set(historical))
        artifacts = self.module('workflow_artifacts')
        start = datetime(2026, 1, 1, tzinfo=timezone.utc)
        artifacts.verify_owner_duration(start, start, start + timedelta(seconds=400), collection.ROLES.WORKFLOW)
        with self.assertRaises(ValueError):
            artifacts.verify_owner_duration(start, start, start + timedelta(seconds=600), collection.ROLES.WORKFLOW)
        with self.assertRaises(ValueError):
            artifacts.verify_owner_duration(start, start, start + timedelta(seconds=180), '.github/workflows/std.yml')
        self.assertEqual(artifacts.GitHubAPI('bijux/bijux-ui', 'fixture', deadline_seconds=300, clock=lambda: 0).remaining(), 60)
        with self.assertRaises(ValueError):
            artifacts.GitHubAPI('bijux/bijux-std', 'fixture', deadline_seconds=300, clock=lambda: 0)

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

    def test_fixture_provenance_distinguishes_checkout_from_copied_sources(self):
        path = self.root / 'v1/tests/bijux-docs/generated/source_ownership.py'
        spec = importlib.util.spec_from_file_location('fixture_source_ownership', path)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        shared = self.root / 'v1/shared/bijux-docs'
        actual = module.observe(self.root / 'v1', shared)
        self.assertEqual(actual['source_sha'], self.git('rev-parse', 'HEAD'))
        self.assertFalse(actual['source_tree_dirty'])
        (shared / 'fixture.css').write_text('changed source')
        self.assertTrue(module.observe(self.root / 'v1', shared)['source_tree_dirty'])
        copied = self.root / 'artifacts/copied/v1/shared/bijux-docs'
        copied.mkdir(parents=True)
        self.assertIsNone(module.observe(copied.parents[1], copied)['source_sha'])

    def test_public_fixture_rejects_changed_or_wrong_source(self):
        faults = self.module('frontend_faults')
        identity = {'head': 'a' * 40, 'files': {'v1/shared/bijux-docs/asset.css': 'b' * 64}}
        manifest = {'source_sha': 'a' * 40, 'source_files': {'asset.css': 'b' * 64}}
        faults.validate_public_source(manifest, identity)
        for bad in ({**manifest, 'source_sha': 'c' * 40},
                    {**manifest, 'source_files': {'asset.css': 'd' * 64}},
                    {**manifest, 'source_files': {}}):
            with self.subTest(manifest=bad), self.assertRaisesRegex(ValueError, 'does not bind'):
                faults.validate_public_source(bad, identity)

    def test_ui_rerun_recovery_is_not_enabled_for_unrelated_repositories(self):
        controllers = self.module('workflow_controllers')
        with mock.patch.dict(os.environ, {'GITHUB_REPOSITORY': 'bijux/bijux-ui', 'GITHUB_RUN_ATTEMPT': '2'}, clear=True):
            self.assertTrue(controllers.recovery())
        with mock.patch.dict(os.environ, {'GITHUB_REPOSITORY': 'bijux/bijux-std', 'GITHUB_RUN_ATTEMPT': '2'}, clear=True):
            self.assertFalse(controllers.recovery())

    def test_failed_fault_owner_makes_browser_aggregate_fail(self):
        gate = self.module('browser_gate')
        gate.ARTIFACTS.mkdir(parents=True)
        with mock.patch.dict(os.environ, {'FAULT_PUBLIC_RESULT': 'failure'}, clear=True):
            with self.assertRaisesRegex(ValueError, 'failed or was cancelled'):
                gate.aggregate()
        receipt = json.loads((gate.ARTIFACTS / 'navigation-qualification.json').read_text())
        self.assertEqual(receipt['status'], 'failed')

    def test_renderer_observation_binds_the_ui_workflow_and_clean_source(self):
        path = self.root / 'v1/shared/bijux-docs/tooling/security/renderer_fingerprints.py'
        spec = importlib.util.spec_from_file_location('renderer_observer_fixture', path)
        observer = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(observer)
        result = observer.source_snapshot(self.root)
        self.assertEqual(result['sha'], self.git('rev-parse', 'HEAD'))
        self.assertIn('.github/workflows/mkdocs-browser.yml', {item['path'] for item in result['files']})
        (self.root / '.github/workflows/mkdocs-browser.yml').write_text('changed workflow')
        with self.assertRaisesRegex(ValueError, 'Tracked source must be clean'):
            observer.source_snapshot(self.root)

    def test_child_controls_import_the_owning_repository_without_ambient_pythonpath(self):
        publication = self.module('publication_gate')
        renderer = self.module('renderer_controls')
        with mock.patch.dict(os.environ, {'PYTHONPATH': '/unrelated'}, clear=True):
            self.assertEqual(publication.fixture_environment()['PYTHONPATH'], str(self.root))
            self.assertEqual(renderer.node_environment(Path('/tools/node'))['PYTHONPATH'], str(self.root))

    def test_setup_runtime_owns_its_copy_and_preserves_existing_outputs(self):
        setup = self.module('setup_runtime')
        runtime = self.root / 'artifacts/v1/development/runtimes/locked-fixture'
        (runtime / 'node/node_modules').mkdir(parents=True)
        (runtime / 'node/node_modules/owned').write_text('locked runtime')
        state = runtime.parents[1] / 'runtime.json'
        state.write_text(json.dumps({'runtime': str(runtime)}))
        output = self.root / 'artifacts/runtime-output.txt'
        with mock.patch.object(setup.subprocess, 'run'), mock.patch.dict(os.environ, {'GITHUB_OUTPUT': str(output)}):
            self.assertEqual(setup.main(), 0)
            with self.assertRaisesRegex(ValueError, 'Preserve the existing browser runtime'):
                setup.main()
        target = self.root / 'artifacts/v1/bijux-docs/node-runtime/node_modules/owned'
        self.assertEqual(target.read_text(), 'locked runtime')
        self.assertIn(str(runtime / 'python/bin/python'), output.read_text())
        self.assertFalse((self.root / 'v1/tests/bijux-docs/node_modules').exists())

    def test_projection_refusal_requires_the_expected_error_and_unchanged_public_bytes(self):
        publication = self.module('publication_gate')
        output = self.root / 'artifacts/command-control'
        folder = output / 'case'
        folder.mkdir(parents=True)
        (folder / 'witness.txt').write_text('real fixture witness')
        identifier = 'test_runtime_admission_rejects_changed_owned_bundle_before_cleanup'
        original = {'id': identifier, 'status': 'passed', 'errors': [],
                    'public_before': {'index.html': 'before'}, 'public_after': {'index.html': 'before'},
                    'commands': [{'argv': ['make', 'docs-check'], 'returncode': 2,
                                  'stderr': 'Generated docs projection differs'}],
                    'artifacts': {'witness.txt': hashlib.sha256(b'real fixture witness').hexdigest()}}
        def check(data):
            body = json.dumps(data).encode()
            (folder / 'case.json').write_bytes(body)
            publication.validate_case({'id': identifier, 'receipt': 'case/case.json',
                                       'receipt_sha256': hashlib.sha256(body).hexdigest()}, output)
        check(original)
        for changed in ({**original, 'public_after': {'index.html': 'changed'}},
                        {**original, 'commands': [{'argv': ['make', 'docs-check'], 'returncode': 2, 'stderr': 'unrelated failure'}]}):
            with self.subTest(changed=changed), self.assertRaisesRegex(ValueError, 'Changed projection'):
                check(changed)


if __name__ == '__main__':
    unittest.main()
