"""Keep local runtime evidence bound to the image inspected before execution."""
import contextlib
import importlib.util
import io
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location('verify_image', ROOT / 'tooling/verify_image.py')
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)


class ImageVerificationTests(unittest.TestCase):
    def test_retagged_reference_cannot_change_executed_image(self):
        artifacts = ROOT.parent / 'artifacts/v1/image-identity'
        artifacts.mkdir(parents=True, exist_ok=True)
        inspected = 'sha256:' + 'a' * 64
        calls = []
        def run(argv, **kwargs):
            if argv[:3] == ['docker', 'image', 'inspect']:
                return subprocess.CompletedProcess(argv, 0, json.dumps([{
                    'Id': inspected, 'Os': 'linux', 'Architecture': 'arm64',
                    'Config': {'User': '65532:65532', 'Entrypoint': ['python', '-m', 'mkdocs']},
                }]), '')
            calls.append(argv)
            mounts = [argv[i + 1] for i, value in enumerate(argv) if value == '-v']
            source = Path(next(value.split(':/workspace:')[0] for value in mounts if ':/workspace:' in value))
            output = Path(next(value.split(':/output')[0] for value in mounts if value.endswith(':/output')))
            site_url = next(line.split(': ', 1)[1] for line in (source / 'mkdocs.yml').read_text().splitlines() if line.startswith('site_url:'))
            (output / 'site').mkdir()
            (output / 'site/index.html').write_text('A local documentation page. ' + site_url)
            return subprocess.CompletedProcess(argv, 0, '', '')
        with tempfile.TemporaryDirectory(dir=artifacts) as fixture:
            with patch.object(MODULE.tempfile, 'mkdtemp', return_value=fixture), patch.object(MODULE.subprocess, 'run', side_effect=run), patch('sys.argv', ['verify_image.py', 'mutable:retagged']), contextlib.redirect_stdout(io.StringIO()) as stdout:
                self.assertEqual(MODULE.main(), 0)
            self.assertEqual(json.loads(stdout.getvalue())['image'], inspected)
            self.assertEqual(len(calls), 2)
            self.assertTrue(all(argv[argv.index('build') - 1] == inspected for argv in calls))
