"""Keep the real-consumer fixture limited to verified managed projections."""
import hashlib
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

from v1.tooling.distribution import gnss_consumer


class GnssConsumerTests(unittest.TestCase):
    def setUp(self):
        parent = Path(__file__).resolve().parents[3] / 'artifacts/v1/gnss-consumer-tests'
        parent.mkdir(parents=True, exist_ok=True)
        self.temporary = tempfile.TemporaryDirectory(dir=parent)
        self.addCleanup(self.temporary.cleanup)
        self.work = Path(self.temporary.name)
        self.root = self.work / 'source'
        self.root.mkdir()
        (self.root / '.bijux').mkdir()
        self.projected = self.root / 'docs/overrides/partials/header.html'
        self.projected.parent.mkdir(parents=True)
        self.projected.write_text('managed')
        self.authored = self.root / 'docs/custom.css'
        self.authored.write_text('authored')
        self.manifest = self.root / '.bijux/docs-projection.json'
        self.manifest.write_text(json.dumps({'files': {'docs/overrides/partials/header.html':
            {'sha256': hashlib.sha256(b'managed').hexdigest()}}}))

    def test_prepare_preserves_authored_files_and_records_exact_removed_projections(self):
        self.assertEqual(gnss_consumer.prepare(self.root), ['docs/overrides/partials/header.html'])
        self.assertFalse(self.projected.exists())
        self.assertEqual(self.authored.read_text(), 'authored')
        self.assertTrue((self.root / 'docs/overrides/partials/site-head.html').exists())

    def test_prepare_rejects_changed_or_unsafe_projections_before_removing_any(self):
        value = json.loads(self.manifest.read_text())
        value['files']['docs/assets/../authored'] = {'sha256': '0' * 64}
        self.manifest.write_text(json.dumps(value))
        with self.assertRaises(ValueError): gnss_consumer.prepare(self.root)
        self.assertEqual(self.projected.read_text(), 'managed')
        value['files'].pop('docs/assets/../authored')
        self.manifest.write_text(json.dumps(value))
        self.projected.write_text('modified')
        with self.assertRaises(ValueError): gnss_consumer.prepare(self.root)
        self.assertEqual(self.projected.read_text(), 'modified')

    def test_qualification_requires_identical_real_consumer_output(self):
        (self.root / '.git').mkdir()
        wheel = self.work / 'wheel'
        wheel.mkdir()
        revision = 'a' * 40
        image = 'ghcr.io/bijux/bijux-ui@sha256:' + 'b' * 64
        files = {name: 'c' * 64 for name in ('index.html', 'search/search_index.json', 'sitemap.xml',
            'bijux-gnss-nav/quality/invariants/index.html', 'bijux-gnss-core/interfaces/artifact-contracts/index.html')}
        receipt = {'source': {'revision': revision}, 'input': {'docs/index.md': 'd' * 64},
                   'git_history': {'head': 'e' * 40}, 'output': files}
        def run(command, **kwargs):
            if command[0] == 'git':
                output = ('false\n' if '--is-shallow-repository' in command else
                          'e' * 40 + '\n' if 'rev-parse' in command else '')
                return subprocess.CompletedProcess(command, 0, output, '')
            return subprocess.CompletedProcess(command, 0, json.dumps(receipt).encode(), b'')
        with patch.object(gnss_consumer.subprocess, 'run', side_effect=run), \
             patch.object(gnss_consumer, 'native_attempt', return_value=(7, 1)):
            result = gnss_consumer.qualify(self.root, wheel, image, self.work / 'evidence', revision)
        self.assertEqual((result['validation'], result['consumer_revision'], result['output_files']), ('passed', 'e' * 40, 5))
        self.projected.write_text('managed')
        def changed(command, **kwargs):
            result = run(command, **kwargs)
            if command[0] == 'docker' and '/opt/bijux-ui/build_consumer.py' in command:
                altered = {**receipt, 'output': {**files, 'index.html': 'f' * 64}}
                return subprocess.CompletedProcess(command, 0, json.dumps(altered).encode(), b'')
            return result
        with patch.object(gnss_consumer.subprocess, 'run', side_effect=changed), \
             patch.object(gnss_consumer, 'native_attempt', return_value=(7, 1)), \
             self.assertRaisesRegex(ValueError, 'outputs differ'):
            gnss_consumer.qualify(self.root, wheel, image, self.work / 'changed-evidence', revision)

    def test_qualification_retains_the_consumer_error_on_failure(self):
        (self.root / '.git').mkdir()
        wheel = self.work / 'wheel'
        wheel.mkdir()
        image = 'ghcr.io/bijux/bijux-ui@sha256:' + 'b' * 64
        def run(command, **kwargs):
            if command[0] == 'git':
                output = ('false\n' if '--is-shallow-repository' in command else
                          'e' * 40 + '\n' if 'rev-parse' in command else '')
                return subprocess.CompletedProcess(command, 0, output, '')
            return subprocess.CompletedProcess(command, 1, b'', b'consumer diagnostic')
        with patch.object(gnss_consumer.subprocess, 'run', side_effect=run), \
             self.assertRaisesRegex(ValueError, 'consumer diagnostic'):
            gnss_consumer.qualify(self.root, wheel, image, self.work / 'failed-evidence', 'a' * 40)
        self.assertEqual((self.work / 'failed-evidence/source.log').read_bytes(), b'consumer diagnostic')

    def test_qualification_rejects_shallow_git_history(self):
        for status, output in ((0, 'true\n'), (0, ''), (1, 'false\n')):
            with self.subTest(status=status, output=output), \
                 patch.object(gnss_consumer.subprocess, 'run', return_value=subprocess.CompletedProcess([], status, output, '')):
                with self.assertRaisesRegex(ValueError, 'history is incomplete'):
                    gnss_consumer.require_full_history(self.root)


if __name__ == '__main__':
    unittest.main()
