"""Keep per-build projection separate from read-only authored inputs."""
import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location('build_consumer', ROOT / 'tooling/build_consumer.py')
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)


class ConsumerBuildTests(unittest.TestCase):
    def setUp(self):
        artifacts = ROOT.parent / 'artifacts/v1/consumer-boundaries'
        artifacts.mkdir(parents=True, exist_ok=True)
        self.directory = tempfile.TemporaryDirectory(dir=artifacts)
        self.root = Path(self.directory.name)
        self.source = self.root / 'input'
        self.source.mkdir()
        self.scratch = self.root / 'scratch'
        self.scratch.mkdir()

    def tearDown(self):
        self.directory.cleanup()

    def test_optional_navigation_directory_is_bound_to_authored_bytes(self):
        directory = self.source / 'navigation.json'
        directory.write_text(json.dumps({'schema': 1, 'label': 'Research sites', 'links': [
            {'key': 'atlas', 'label': 'Atlas', 'url': 'https://example.org/atlas/'}]}))
        before = MODULE.inventory(self.source, authored=True)
        self.assertIsNone(MODULE.navigation_directory(self.source, None, before))
        selected = MODULE.navigation_directory(self.source, 'navigation.json', before)
        self.assertEqual(selected['sha256'], before['navigation.json'])
        self.assertEqual(selected['label'], 'Research sites')
        self.assertEqual(selected['links'][0]['key'], 'atlas')
        directory.write_text(directory.read_text().replace('Atlas', 'Changed'))
        with self.assertRaisesRegex(ValueError, 'changed'):
            MODULE.navigation_directory(self.source, 'navigation.json', before)

    def test_navigation_directory_rejects_bad_schema_duplicate_keys_and_urls(self):
        directory = self.source / 'navigation.json'
        documents = [
            '{"schema":1,"schema":1,"label":"Sites","links":[]}',
            json.dumps({'schema': True, 'label': 'Sites', 'links': []}),
            json.dumps({'schema': 2, 'label': 'Sites', 'links': []}),
            json.dumps({'schema': 1, 'label': '', 'links': []}),
            json.dumps({'schema': 1, 'label': 'Sites', 'links': [
                {'key': 'x', 'label': 'X', 'url': 'https://example.org/'},
                {'key': 'x', 'label': 'Y', 'url': 'https://example.org/y'}]}),
            json.dumps({'schema': 1, 'label': 'Sites', 'links': [
                {'key': 'x', 'label': 'X', 'url': 'https://user:pass@example.org/'}]}),
            json.dumps({'schema': 1, 'label': 'Sites', 'links': [
                {'key': 'x', 'label': 'X', 'url': 'javascript:alert(1)'}]}),
        ]
        for content in documents:
            with self.subTest(content=content):
                directory.write_text(content)
                with self.assertRaises(ValueError):
                    MODULE.navigation_directory(self.source, 'navigation.json', MODULE.inventory(self.source, authored=True))
        for name in ('../navigation.json', '/navigation.json', 'missing.json'):
            with self.subTest(name=name), self.assertRaises(ValueError):
                MODULE.navigation_directory(self.source, name, MODULE.inventory(self.source, authored=True))

    def test_refuses_aliases_and_overlapping_mutable_directories(self):
        MODULE.directories(self.source, self.root / 'output', self.scratch)
        for output, scratch in [(self.source / 'output', self.scratch),
                                (self.root / 'output', self.source),
                                (self.root / 'output', self.root)]:
            with self.assertRaises(ValueError):
                MODULE.directories(self.source, output, scratch)
        alias = self.root / 'alias'
        alias.symlink_to(self.source, target_is_directory=True)
        with self.assertRaises(ValueError):
            MODULE.directories(alias, self.root / 'output', self.scratch)

    def test_refuses_existing_output_and_authored_asset_conflicts(self):
        output = self.root / 'output'
        output.mkdir()
        (output / 'owned').write_text('preserved')
        with self.assertRaises(ValueError):
            MODULE.directories(self.source, output, self.scratch)
        source = self.source / 'asset'
        source.write_text('bundled')
        with self.assertRaises(ValueError):
            MODULE.install(source, output / 'owned')
        self.assertEqual((output / 'owned').read_text(), 'preserved')

    def test_inventory_ignores_only_non_input_roots_and_binds_internal_links(self):
        (self.source / 'docs').mkdir()
        (self.source / 'docs/index.md').write_text('# Reader')
        before = MODULE.inventory(self.source, authored=True)
        self.assertEqual(list(before), ['docs/index.md'])
        (self.source / 'artifacts').mkdir()
        (self.source / 'artifacts/cache').write_text('not an authored input')
        self.assertEqual(MODULE.inventory(self.source, authored=True), before)
        (self.source / 'docs/alias.md').symlink_to(self.source / 'docs/index.md')
        with self.assertRaises(ValueError):
            MODULE.inventory(self.source, authored=True)
        (self.source / 'docs/alias.md').unlink()
        (self.source / 'docs/alias.md').symlink_to('index.md')
        inventory = MODULE.inventory(self.source, authored=True)
        self.assertEqual(inventory['docs/alias.md'], MODULE.link_identity('index.md'))
        (self.source / 'docs/alias.md').unlink()
        (self.source / 'docs/alias.md').symlink_to('missing.md')
        with self.assertRaises(ValueError):
            MODULE.inventory(self.source, authored=True)

    def test_copies_physical_internal_file_and_directory_links_without_mutating_source(self):
        (self.source / 'LICENSE').write_text('license')
        (self.source / 'crates/python').mkdir(parents=True)
        (self.source / 'crates/python/LICENSE').symlink_to('../../LICENSE')
        (self.source / 'evidence/dag/empty').mkdir(parents=True)
        (self.source / 'evidence/empty').symlink_to('dag/empty', target_is_directory=True)
        original = MODULE.inventory(self.source, authored=True)
        project = self.scratch / 'project'
        MODULE.copy_inputs(self.source, project, original)
        self.assertEqual((project / 'crates/python/LICENSE').read_text(), 'license')
        self.assertTrue((project / 'evidence/empty').is_dir())
        self.assertTrue((project / 'evidence/empty').is_symlink())
        self.assertEqual(MODULE.inventory(self.source, authored=True), original)

    def test_refuses_escaping_excluded_chained_and_directory_alias_targets(self):
        (self.source / 'docs').mkdir()
        (self.source / 'docs/index.md').write_text('content')
        (self.source / 'artifacts').mkdir()
        (self.source / 'artifacts/cache').write_text('not an input')
        outside = self.root / 'outside'
        outside.write_text('outside')
        link = self.source / 'link'
        for value in ('../outside', str(outside), 'artifacts/cache', 'missing'):
            with self.subTest(value=value):
                link.symlink_to(value)
                with self.assertRaises(ValueError):
                    MODULE.inventory(self.source, authored=True)
                link.unlink()
        link.symlink_to('docs/index.md')
        chain = self.source / 'chain'
        chain.symlink_to('link')
        with self.assertRaises(ValueError):
            MODULE.inventory(self.source, authored=True)
        chain.unlink()
        link.unlink()
        alias = self.source / 'alias'
        alias.symlink_to('docs', target_is_directory=True)
        chain.symlink_to('alias/index.md')
        with self.assertRaises(ValueError):
            MODULE.inventory(self.source, authored=True)

    def test_refuses_directory_link_cycles(self):
        (self.source / 'left').mkdir()
        (self.source / 'right').mkdir()
        (self.source / 'left/to-right').symlink_to('../right', target_is_directory=True)
        (self.source / 'right/to-left').symlink_to('../left', target_is_directory=True)
        with self.assertRaisesRegex(ValueError, 'cannot contain other links'):
            MODULE.inventory(self.source, authored=True)

    def test_refuses_noncanonical_link_that_depends_on_an_empty_intermediate_directory(self):
        (self.source / 'via').mkdir()
        (self.source / 'docs').mkdir()
        (self.source / 'docs/index.md').write_text('content')
        (self.source / 'alias.md').symlink_to('via/../docs/index.md')
        with self.assertRaisesRegex(ValueError, 'canonical'):
            MODULE.inventory(self.source, authored=True)

    def test_shell_resource_destinations_match_projection_and_reject_unsafe_paths(self):
        shared = ROOT / 'shared/bijux-docs'
        path = shared / 'tooling/configuration/shell_resources.py'
        spec = importlib.util.spec_from_file_location('shell_resource_contract', path)
        resources = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(resources)
        projector_spec = importlib.util.spec_from_file_location('shell_projection', shared / 'tooling/scripts/project_bijux_docs.py')
        projector = importlib.util.module_from_spec(projector_spec)
        projector_spec.loader.exec_module(projector)
        examples = {'partials/main.html': 'overrides/main.html',
                    'partials/header.html': 'overrides/partials/header.html',
                    'assets/bijux_icon.png': 'assets/bijux_icon.png',
                    'styles/extra.css': 'assets/styles/extra.css',
                    'scripts/nav-sync.js': 'assets/javascripts/navigation-sync.js',
                    'scripts/bootstrap.js': 'assets/javascripts/shell/bootstrap.js'}
        for source, expected in examples.items():
            with self.subTest(source=source):
                self.assertEqual(resources.destination(source), expected)
                self.assertEqual(projector.source_destination('bijux-docs/' + source), 'docs/' + expected)
        policy = json.loads((ROOT / 'tooling/quality/shell-resources.json').read_text())
        for source, entry in policy['resources'].items():
            self.assertEqual(resources.destination(source), entry['destination'], source)
            self.assertEqual(projector.source_destination('bijux-docs/' + source), 'docs/' + entry['destination'])
        for source in ('../outside.js', 'scripts/../escape.js', '/assets/a', 'scripts/unknown.css'):
            with self.subTest(source=source), self.assertRaises(ValueError):
                resources.destination(source)

    def test_existing_bundled_templates_are_accepted_only_when_byte_identical(self):
        custom = self.source / 'overrides'
        custom.mkdir()
        target = self.root / 'bundled-overrides'
        target.mkdir()
        source = ROOT / 'shared/bijux-docs/partials'
        for path in source.rglob('*.html'):
            name = path.relative_to(source)
            relative = name if name.as_posix() == 'main.html' else Path('partials') / name
            for root in (custom, target):
                destination = root / relative
                destination.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(path, destination)
        before_custom = MODULE.inventory(custom)
        before_target = MODULE.inventory(target)
        MODULE.install_templates(custom, target)
        self.assertEqual(MODULE.inventory(custom), before_custom)
        self.assertEqual(MODULE.inventory(target), before_target)

    def test_changed_unknown_or_aliased_templates_are_refused_without_replacement(self):
        custom = self.source / 'overrides'
        (custom / 'partials').mkdir(parents=True)
        target = self.root / 'bundled-overrides'
        (target / 'partials').mkdir(parents=True)
        (target / 'partials/header.html').write_text('bundled header')
        header = custom / 'partials/header.html'
        header.write_text('different authored header')
        with self.assertRaisesRegex(ValueError, 'bundled'):
            MODULE.install_templates(custom, target)
        self.assertEqual((target / 'partials/header.html').read_text(), 'bundled header')
        header.unlink()
        (custom / 'partials/unknown.html').write_text('unknown')
        with self.assertRaisesRegex(ValueError, 'bundled'):
            MODULE.install_templates(custom, target)
        (custom / 'partials/unknown.html').unlink()
        header.symlink_to(target / 'partials/header.html')
        with self.assertRaises(ValueError):
            MODULE.install_templates(custom, target)

    def test_existing_site_head_override_remains_supported(self):
        custom = self.source / 'overrides'
        (custom / 'partials').mkdir(parents=True)
        target = self.root / 'bundled-overrides'
        target.mkdir()
        (custom / 'partials/site-head.html').write_text('<meta name="consumer">')
        MODULE.install_templates(custom, target)
        self.assertEqual((target / 'partials/site-head.html').read_text(), '<meta name="consumer">')

    def test_dormant_analytics_template_is_ignored_but_configured_integration_is_refused(self):
        custom = self.source / 'overrides'
        (custom / 'partials/integrations/analytics').mkdir(parents=True)
        template = custom / 'partials/integrations/analytics/plausible.html'
        template.write_text('<script src="https://example.invalid/analytics.js"></script>')
        target = self.root / 'bundled-overrides'
        target.mkdir()
        MODULE.install_templates(custom, target)
        self.assertEqual(MODULE.inventory(target), {})
        with self.assertRaisesRegex(ValueError, 'bundled'):
            MODULE.install_templates(custom, target, analytics_configured=True)

    def test_git_history_is_copied_without_mutating_input_and_detects_changes(self):
        def git(*args):
            return subprocess.run(['git', '-C', str(self.source), *args], check=True,
                                  capture_output=True, text=True).stdout.strip()
        self.assertIsNone(MODULE.git_history(self.source))
        git('init', '-q')
        git('config', 'user.name', 'Test')
        git('config', 'user.email', 'test@example.invalid')
        (self.source / 'index.md').write_text('first')
        git('add', 'index.md')
        git('-c', 'commit.gpgsign=false', 'commit', '-qm', 'first')
        before = MODULE.git_history(self.source)
        other = self.root / 'other'
        other.mkdir()
        subprocess.run(['git', '-C', str(other), 'init', '-q'], check=True)
        with patch.dict(os.environ, {'GIT_DIR': str(other / '.git'),
                                     'GIT_WORK_TREE': str(other)}):
            self.assertEqual(MODULE.git_history(self.source), before)
            MODULE.copy_git_history(self.source, self.scratch / 'unredirected', before)
        project = self.scratch / 'project'
        original = subprocess.run
        def inspect(command, **kwargs):
            if command[1] == 'clone':
                configuration = kwargs['env']['GIT_CONFIG_GLOBAL']
                paths = subprocess.check_output(['git', 'config', '--file', configuration, '--get-all', 'safe.directory'], text=True).splitlines()
                self.assertEqual(paths, [str(self.source), str(self.source / '.git')])
            return original(command, **kwargs)
        with patch.object(MODULE.subprocess, 'run', side_effect=inspect):
            MODULE.copy_git_history(self.source, project, before)
        self.assertEqual(MODULE.git_history(project), before)
        self.assertEqual(git('status', '--porcelain'), '')
        (self.source / 'index.md').write_text('second')
        git('add', 'index.md')
        git('-c', 'commit.gpgsign=false', 'commit', '-qm', 'second')
        self.assertNotEqual(MODULE.git_history(self.source), before)

    def test_git_history_rejects_linked_git_directory(self):
        (self.source / '.git').symlink_to(self.root / 'other', target_is_directory=True)
        with self.assertRaisesRegex(ValueError, 'physical'):
            MODULE.git_history(self.source)

    def test_artifact_receipt_comparison_refuses_changed_bytes_and_unknown_schema(self):
        path = ROOT / 'shared/bijux-docs/tooling/verification/artifact_receipt.py'
        spec = importlib.util.spec_from_file_location('artifact_receipt_contract', path)
        verifier = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(verifier)
        observed = {'configuration': 'mkdocs.yml', 'input': {'docs/index.md': 'input-digest'},
                    'git_history': None, 'bundle': {'styles/extra.css': 'bundle-digest'},
                    'output': {'index.html': 'output-digest'}, 'interface': 'bijux-ui/mkdocs-image',
                    'interface_sha256': 'interface-digest', 'source': {'revision': 'source-revision'},
                    'profile_sha256': 'profile-digest', 'platform': {'system': 'Linux'},
                    'python': '3.11', 'notice_sha256': 'notice-digest', 'packages': {'mkdocs': '1.6'}}
        receipt = {'schema': 1, 'line': 'mkdocs', **observed}
        verifier.compare(receipt, observed)
        files = {'index.html': 'a' * 64, 'guide/index.html': 'b' * 64, 'assets/app.js': 'c' * 64}
        artifact = verifier.manifest(files, 'mkdocs.yml', observed['source'])
        self.assertEqual(artifact['routes'], {'/': 'index.html', '/guide/': 'guide/index.html'})
        observed_with_files = {**observed, 'output': files}
        verifier.compare({**receipt, 'output': files, 'artifact_manifest': artifact}, observed_with_files)
        with self.assertRaises(ValueError):
            verifier.compare({**receipt, 'output': files, 'artifact_manifest': {**artifact, 'schema': 2}}, observed_with_files)
        with self.assertRaises(ValueError):
            verifier.manifest({'../escape.html': 'a' * 64}, 'mkdocs.yml', observed['source'])
        with self.assertRaises(ValueError):
            verifier.manifest({'index.html': 'invalid'}, 'mkdocs.yml', observed['source'])
        with self.assertRaises(ValueError):
            verifier.compare({**receipt, 'artifact_manifest': artifact}, observed)
        for change in ({'schema': 2}, {'schema': True}, {'line': 'other'},
                       {'output': {'index.html': 'changed'}}, {'source': {'revision': 'other'}}):
            with self.subTest(change=change), self.assertRaises(ValueError):
                verifier.compare({**receipt, **change}, observed)
        with self.assertRaises(ValueError):
            verifier.compare(receipt, {**observed, 'unexpected': True})

    def test_receipt_refuses_changed_input_output_and_runtime_identity(self):
        output = self.root / 'output'
        output.mkdir()
        (output / 'index.html').write_text('rendered')
        (self.source / 'index.md').write_text('authored')
        bundle = self.root / 'distribution/mkdocs'
        bundle.mkdir(parents=True)
        (bundle / 'asset').write_text('bundled')
        verifier = bundle / 'tooling/verification/artifact_receipt.py'
        verifier.parent.mkdir(parents=True)
        shutil.copyfile(ROOT / 'shared/bijux-docs/tooling/verification/artifact_receipt.py', verifier)
        (bundle.parent / 'source.json').write_text('{"revision":null}')
        (bundle.parent / 'profile.json').write_text('{"schema":1}')
        (bundle.parent / 'LICENSE').write_text('notice')
        with patch.object(MODULE, 'BUNDLE', bundle), patch.object(MODULE.importlib.metadata, 'version', return_value='1.0'):
            receipt = {'schema': 1, 'line': 'mkdocs', 'configuration': 'mkdocs.yml', **MODULE.identity(),
                       'input': MODULE.inventory(self.source, authored=True),
                       'output': MODULE.inventory(output), 'bundle': MODULE.inventory(bundle)}
            self.assertEqual(MODULE.check(self.source, output, receipt)['validation'], 'passed')
            marker = self.root / 'executed-untrusted-module'
            original_verifier = verifier.read_bytes()
            verifier.write_text('from pathlib import Path\nPath(' + repr(str(marker)) + ').touch()\n')
            with self.assertRaises(ValueError):
                MODULE.load_bundle_module('tooling/verification/artifact_receipt.py',
                                          receipt['bundle']['tooling/verification/artifact_receipt.py'])
            with self.assertRaises(ValueError):
                MODULE.check(self.source, output, receipt)
            self.assertFalse(marker.exists())
            verifier.write_bytes(original_verifier)
            for key in ['configuration', 'input', 'output', 'bundle', 'interface_sha256', 'source', 'platform', 'packages', 'python']:
                with self.subTest(key=key), self.assertRaises(ValueError):
                    MODULE.check(self.source, output, {**receipt, key: None})
            with self.assertRaises(ValueError):
                MODULE.check(self.source, output, receipt, 'another.yml')
            (output / 'index.html').write_text('changed')
            with self.assertRaises(ValueError):
                MODULE.check(self.source, output, receipt)
