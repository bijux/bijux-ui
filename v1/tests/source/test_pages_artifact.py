"""Verify the exact Pages archive boundary with independent fixtures."""
from __future__ import annotations

import hashlib
import json
from io import BytesIO
from pathlib import Path
import tarfile
import subprocess
import sys
import tempfile
import unittest

from v1.tooling.publication import pages_artifact


class PagesArtifactTests(unittest.TestCase):
    def setUp(self):
        root = Path(__file__).resolve().parents[3] / 'artifacts/v1/pages-artifact-tests'
        root.mkdir(parents=True, exist_ok=True)
        self.temp = tempfile.TemporaryDirectory(dir=root)
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.site = self.root / 'site'
        self.site.mkdir()
        (self.site / 'index.html').write_bytes(b'home')
        (self.site / '.nojekyll').write_bytes(b'')
        self.origin = {'repository': 'independent/site', 'commit': 'a' * 40}
        self.expected = {'schema': 1, 'configuration': 'site', 'origin': self.origin,
                         'files': {'.nojekyll': hashlib.sha256(b'').hexdigest(),
                                   'index.html': hashlib.sha256(b'home').hexdigest()},
                         'routes': {'/': 'index.html'}}
        self.tar = self.root / 'site.tar'

    def make_archive(self, entries):
        with tarfile.open(self.tar, 'w') as target:
            for name, content in entries:
                item = tarfile.TarInfo('./' + name)
                item.size = len(content)
                target.addfile(item, BytesIO(content))

    def test_tree_matches_independent_manifest_and_detects_mutation(self):
        self.assertEqual(pages_artifact.tree(self.site, 'site', self.origin), self.expected)
        (self.site / 'index.html').write_bytes(b'changed')
        self.assertNotEqual(pages_artifact.tree(self.site, 'site', self.origin), self.expected)
        (self.site / 'index.html').unlink()
        with self.assertRaises(ValueError):
            pages_artifact.tree(self.site, 'site', self.origin)

    def test_upload_archive_requires_the_verified_bytes(self):
        self.make_archive([('index.html', b'home'), ('.nojekyll', b'')])
        pages_artifact.archive(self.tar, self.expected)
        pages_artifact.archive(self.tar, self.expected)
        for entries in ([('index.html', b'changed'), ('.nojekyll', b'')],
                        [('index.html', b'home')],
                        [('index.html', b'home'), ('index.html', b'home'), ('.nojekyll', b'')],
                        [('../escape', b'home')]):
            with self.subTest(entries=entries):
                self.make_archive(entries)
                with self.assertRaises(ValueError):
                    pages_artifact.archive(self.tar, self.expected)

    def test_cli_refuses_stale_tree_and_unknown_receipt_schema(self):
        receipt = self.root / 'receipt.json'
        script = Path(pages_artifact.__file__)
        command = [sys.executable, '-B', str(script), '--site', str(self.site), '--receipt', str(receipt),
                   '--configuration', 'site', '--origin', json.dumps(self.origin)]
        self.assertEqual(subprocess.run([*command[:3], 'capture', *command[3:]], capture_output=True).returncode, 0)
        self.assertEqual(subprocess.run([*command[:3], 'compare', *command[3:]], capture_output=True).returncode, 0)
        (self.site / 'index.html').write_bytes(b'changed')
        self.assertNotEqual(subprocess.run([*command[:3], 'compare', *command[3:]], capture_output=True).returncode, 0)
        receipt.write_text(json.dumps({'schema': 2}))
        self.assertNotEqual(subprocess.run([*command[:3], 'compare', *command[3:]], capture_output=True).returncode, 0)

    def test_links_and_pages_excluded_files_are_rejected(self):
        (self.site / 'link').symlink_to(self.site / 'index.html')
        with self.assertRaises(ValueError):
            pages_artifact.tree(self.site, 'site', self.origin)
        (self.site / 'link').unlink()
        (self.site / '.github').mkdir()
        with self.assertRaises(ValueError):
            pages_artifact.tree(self.site, 'site', self.origin)
        with tarfile.open(self.tar, 'w') as target:
            item = tarfile.TarInfo('./index.html')
            item.type = tarfile.SYMTYPE
            item.linkname = 'elsewhere'
            target.addfile(item)
        with self.assertRaises(ValueError):
            pages_artifact.archive(self.tar, self.expected)
