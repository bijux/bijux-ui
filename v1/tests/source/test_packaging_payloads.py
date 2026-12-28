"""Whole library payloads distinguish patched metadata from stale vendor code."""
import copy
import hashlib
import io
import json
from pathlib import Path
import stat
import tempfile
import unittest
from unittest.mock import patch
import zipfile

from v1.tooling.distribution import packaging_payloads as payloads


class PackagingPayloadTests(unittest.TestCase):
    def setUp(self):
        root = Path('artifacts/packaging-payload-controls')
        root.mkdir(parents=True, exist_ok=True)
        self.directory = tempfile.TemporaryDirectory(dir=root)
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name).resolve()

    def wheel(self, name='pip', extra=None):
        files = {f'{name}/__init__.py': b'VERSION = "1.0"\n',
                 f'{name}/_vendor/library.py': b'patched = True\n',
                 f'{name}-1.0.dist-info/METADATA': f'Name: {name}\nVersion: 1.0\n'.encode()}
        files.update(extra or {})
        path = self.root / (name + '.whl')
        with zipfile.ZipFile(path, 'w') as archive:
            for entry, content in files.items():
                archive.writestr(entry, content)
        return path, hashlib.sha256(path.read_bytes()).hexdigest()

    def installed(self):
        tools = {}
        for name in sorted(payloads.TOOLS):
            path, sha = self.wheel(name)
            tools[name] = payloads.archive(path, name, '1.0', sha)
            with zipfile.ZipFile(path) as archive:
                archive.extractall(self.root / 'site')
        return payloads.manifest(tools), {name: self.root / 'site' for name in tools}

    def test_exact_library_bytes_match_while_metadata_alone_does_not_authorize_vendor_code(self):
        expected, locations = self.installed()
        self.assertEqual(payloads.installed(expected, locations), payloads.expected(expected))
        measured = payloads.expected(expected); measured['pip'][0]['files'] = True
        with self.assertRaises(ValueError): payloads.compare(expected, measured)
        self.assertIs(type(expected['tools']['pip']['roots'][0]['files']), int)
        target = self.root / 'site/setuptools/_vendor/library.py'
        target.write_text('patched = False\n')
        self.assertNotEqual(payloads.installed(expected, locations), payloads.expected(expected))
        self.assertEqual(expected['tools']['setuptools']['version'], '1.0')
        target.write_text('patched = True\n')
        extra = target.parent / 'stale.py'; extra.write_text('old = True\n')
        self.assertNotEqual(payloads.installed(expected, locations), payloads.expected(expected))

    def test_installed_aliases_missing_libraries_and_retired_roots_refuse(self):
        expected, locations = self.installed()
        retired = self.root / 'site/pkg_resources'; retired.mkdir()
        with self.assertRaisesRegex(ValueError, 'retired packaging library'): payloads.installed(expected, locations)
        retired.rmdir()
        target = self.root / 'site/pip/_vendor/library.py'; target.unlink(); target.symlink_to('/unavailable')
        with self.assertRaisesRegex(ValueError, 'alias'): payloads.installed(expected, locations)
        target.unlink(); target.parent.rmdir(); target.parent.parent.rename(self.root / 'removed')
        with self.assertRaisesRegex(ValueError, 'missing'): payloads.installed(expected, locations)

    def test_wheel_hash_precedes_archive_inspection_and_uses_the_captured_bytes(self):
        path, sha = self.wheel()
        with patch.object(payloads.zipfile, 'ZipFile', side_effect=AssertionError('archive opened')):
            with self.assertRaisesRegex(ValueError, 'bytes differ'): payloads.archive(path, 'pip', '1.0', 'a' * 64)
        original = payloads.zipfile.ZipFile
        def mutate_after_read(stream):
            self.assertIsInstance(stream, io.BytesIO)
            path.write_bytes(b'changed after hash')
            return original(stream)
        with patch.object(payloads.zipfile, 'ZipFile', side_effect=mutate_after_read):
            self.assertEqual(payloads.archive(path, 'pip', '1.0', sha)['version'], '1.0')

    def test_wheel_paths_aliases_duplicate_members_and_metadata_refuse(self):
        for extra in [{'../outside': b'bad'}, {'/absolute': b'bad'}, {'pip.data/purelib/extra': b'bad'},
                      {'pip-1.0.dist-info/METADATA': b'Name: wheel\nVersion: 1.0\n'}]:
            path, sha = self.wheel(extra=extra)
            with self.subTest(extra=extra), self.assertRaises(ValueError): payloads.archive(path, 'pip', '1.0', sha)
        path, _ = self.wheel()
        with zipfile.ZipFile(path, 'a') as archive:
            item = zipfile.ZipInfo('pip/alias'); item.create_system = 3; item.external_attr = (stat.S_IFLNK | 0o777) << 16
            archive.writestr(item, '/outside')
        with self.assertRaisesRegex(ValueError, 'alias'): payloads.archive(path, 'pip', '1.0', hashlib.sha256(path.read_bytes()).hexdigest())
        path, _ = self.wheel()
        with zipfile.ZipFile(path, 'a') as archive:
            archive.writestr('pip/__init__.py', b'duplicate')
        with self.assertRaisesRegex(ValueError, 'inventory'): payloads.archive(path, 'pip', '1.0', hashlib.sha256(path.read_bytes()).hexdigest())

    def test_policy_population_and_all_root_identities_are_closed(self):
        value, _ = self.installed()
        for mutate in [lambda item: item['tools'].pop('pip'),
                       lambda item: item.update(unknown=True),
                       lambda item: item.update(absent_roots=[]),
                       lambda item: item['tools']['pip']['roots'][0].update(path='../outside'),
                       lambda item: item['tools']['pip']['roots'][0].update(files=True),
                       lambda item: item['tools']['pip']['roots'][0].update(sha256='unknown')]:
            changed = copy.deepcopy(value); mutate(changed)
            with self.assertRaises(ValueError): payloads.validate(changed)
        self.assertEqual(json.loads(json.dumps(value)), value)


if __name__ == '__main__':
    unittest.main()
