"""Keep per-build projection separate from read-only authored inputs."""
import importlib.util
from pathlib import Path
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

    def test_inventory_ignores_only_non_input_roots_and_refuses_source_links(self):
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

    def test_receipt_refuses_changed_input_output_and_runtime_identity(self):
        output = self.root / 'output'
        output.mkdir()
        (output / 'index.html').write_text('rendered')
        (self.source / 'index.md').write_text('authored')
        bundle = self.root / 'distribution/mkdocs'
        bundle.mkdir(parents=True)
        (bundle / 'asset').write_text('bundled')
        (bundle.parent / 'source.json').write_text('{"revision":null}')
        (bundle.parent / 'profile.json').write_text('{"schema":1}')
        (bundle.parent / 'LICENSE').write_text('notice')
        with patch.object(MODULE, 'BUNDLE', bundle), patch.object(MODULE.importlib.metadata, 'version', return_value='1.0'):
            receipt = {'schema': 1, 'line': 'mkdocs', 'configuration': 'mkdocs.yml', **MODULE.identity(),
                       'input': MODULE.inventory(self.source, authored=True),
                       'output': MODULE.inventory(output), 'bundle': MODULE.inventory(bundle)}
            self.assertEqual(MODULE.check(self.source, output, receipt)['validation'], 'passed')
            for key in ['configuration', 'input', 'output', 'bundle', 'interface_sha256', 'source', 'platform', 'packages', 'python']:
                with self.subTest(key=key), self.assertRaises(ValueError):
                    MODULE.check(self.source, output, {**receipt, key: None})
            with self.assertRaises(ValueError):
                MODULE.check(self.source, output, receipt, 'another.yml')
            (output / 'index.html').write_text('changed')
            with self.assertRaises(ValueError):
                MODULE.check(self.source, output, receipt)
