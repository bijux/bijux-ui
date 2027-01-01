"""Check the local renderer wheel's resource and output boundaries."""
import hashlib
from pathlib import Path
import tempfile
import unittest
from zipfile import ZipFile

from v1.tooling.distribution import package


class MkDocsPackageTests(unittest.TestCase):
    def setUp(self):
        root = Path(__file__).resolve().parents[3] / 'artifacts/v1/package-tests'
        root.mkdir(parents=True, exist_ok=True)
        self.directory = tempfile.TemporaryDirectory(dir=root)
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name)

    def test_wheel_requires_exact_source_resources(self):
        wheel = self.root / 'renderer.whl'
        with ZipFile(wheel, 'w') as archive:
            archive.writestr('bijux_mkdocs/consumer.py', b'renderer')
            archive.writestr('bijux_mkdocs-0.1.0.dist-info/METADATA', b'metadata')
        expected = {'consumer.py': hashlib.sha256(b'renderer').hexdigest()}
        package.verify_wheel(wheel, expected)
        with self.assertRaises(ValueError):
            package.verify_wheel(wheel, {'consumer.py': hashlib.sha256(b'changed').hexdigest()})
        with self.assertRaises(ValueError):
            package.verify_wheel(wheel, {})

    def test_installed_resources_match_wheel_and_reject_mutation(self):
        wheel = self.root / 'renderer.whl'
        with ZipFile(wheel, 'w') as archive:
            archive.writestr('bijux_mkdocs/consumer.py', b'renderer')
        installed = self.root / 'installed'
        installed.mkdir()
        source = installed / 'consumer.py'
        source.write_bytes(b'renderer')
        self.assertEqual(package.verify_install(wheel, installed), 1)
        source.write_bytes(b'changed')
        with self.assertRaises(ValueError):
            package.verify_install(wheel, installed)
        source.unlink()
        source.symlink_to(self.root / 'elsewhere')
        with self.assertRaises(ValueError):
            package.verify_install(wheel, installed)
        source.unlink()
        source.write_bytes(b'renderer')
        (installed / '__pycache__').symlink_to(self.root, target_is_directory=True)
        with self.assertRaises(ValueError):
            package.verify_install(wheel, installed)

    def test_wheel_refuses_unsafe_or_foreign_namespaces(self):
        for entry in ('../escape', 'another_package/file.py', '/absolute'):
            with self.subTest(entry=entry):
                wheel = self.root / 'invalid.whl'
                with ZipFile(wheel, 'w') as archive:
                    archive.writestr(entry, b'bad')
                with self.assertRaises(ValueError):
                    package.verify_wheel(wheel, {})

    def test_image_bundle_does_not_shadow_the_mkdocs_dependency(self):
        self.assertFalse((package.V1 / 'shared/bijux-docs/__init__.py').exists())

    def test_nonempty_or_linked_output_is_never_overwritten(self):
        output = self.root / 'output'
        output.mkdir()
        (output / 'keep').write_text('authored')
        with self.assertRaises(ValueError):
            package.build(output)
        self.assertEqual((output / 'keep').read_text(), 'authored')
        alias = self.root / 'alias'
        alias.symlink_to(output, target_is_directory=True)
        with self.assertRaises(ValueError):
            package.build(alias)


if __name__ == '__main__':
    unittest.main()
