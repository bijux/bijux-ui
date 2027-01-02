"""Require source recovery evidence from both verified consumer outputs."""
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

from v1.tooling.distribution import source_recovery


class SourceRecoveryTests(unittest.TestCase):
    def test_failure_detail_preserves_status_and_both_output_streams(self):
        result = subprocess.CompletedProcess(['consumer'], 7, b'output detail', b'error detail')
        self.assertEqual(source_recovery.failure_detail(result),
                         'exit 7; stdout: output detail; stderr: error detail')

    def test_capture_binds_both_receipts_to_an_independent_install(self):
        parent = Path(__file__).resolve().parents[3] / 'artifacts/v1/source-recovery-tests'
        parent.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=parent) as directory:
            checkout = Path(directory) / 'source'
            run = checkout / 'artifacts/v1/package-consumer/run.one'
            installed = run / 'python/lib/site-packages/bijux_mkdocs'
            installed.mkdir(parents=True)
            (run / 'python/bin').mkdir(parents=True)
            (run / 'python/bin/python').write_text('fixture')
            (run / 'wheel').mkdir()
            (run / 'wheel/bijux_mkdocs-test.whl').write_bytes(b'wheel')
            for name in ('root', 'nested'):
                site = run / name
                site.mkdir()
                (site / 'receipt.json').write_text(json.dumps({'schema': 1, 'line': 'mkdocs',
                    'source': {'repository': 'https://github.com/bijux/bijux-ui'}, 'output': {'index.html': 'digest'}}))
            selected = {'revision': 'a' * 40, 'repository': 'https://github.com/bijux/bijux-ui'}
            def execute(command, **kwargs):
                if kwargs.get('text'):
                    return subprocess.CompletedProcess(command, 0, str(installed) + '\n' if command[0] != 'git' and '-c' in command else '', '')
                return subprocess.CompletedProcess(command, 0, b'', b'')
            with patch.object(source_recovery, 'policy', return_value=selected), \
                 patch.object(source_recovery, 'verify_retained', return_value={'files': 3}), \
                 patch.object(source_recovery.package, 'verify_install'), \
                 patch.object(source_recovery, 'native_attempt', return_value=(5, 2)), \
                 patch.object(source_recovery.subprocess, 'run', side_effect=execute):
                result = source_recovery.capture(checkout)
                self.assertEqual((result['source'], result['run'], result['attempt']), ('a' * 40, 5, 2))
                self.assertEqual(set(result['receipts']), {'root', 'nested'})
                (run / 'nested/receipt.json').write_text('{}')
                with self.assertRaises(ValueError): source_recovery.capture(checkout)


if __name__ == '__main__':
    unittest.main()
