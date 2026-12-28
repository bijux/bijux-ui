"""Keep local runtime evidence bound to the image inspected before execution."""
import contextlib
import importlib.util
import io
import json
from pathlib import Path
import subprocess
import shutil
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location('verify_image', ROOT / 'tooling/verify_image.py')
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)


class ImageVerificationTests(unittest.TestCase):
    def test_retained_consumer_evidence_does_not_traverse_private_image_scratch(self):
        artifacts = ROOT.parent / 'artifacts/v1/image-evidence'
        artifacts.mkdir(parents=True, exist_ok=True)
        inspected = 'sha256:' + 'b' * 64
        private = []
        def run(argv, **kwargs):
            if argv[:3] == ['docker', 'image', 'inspect']:
                return subprocess.CompletedProcess(argv, 0, json.dumps([{
                    'Id': inspected, 'Os': 'linux', 'Architecture': 'amd64',
                    'Config': {'User': '65532:65532', 'Entrypoint': ['python', '-m', 'mkdocs']},
                }]), '')
            mounts = [argv[i + 1] for i, value in enumerate(argv) if value == '-v']
            source = Path(next(value.split(':/workspace:')[0] for value in mounts if ':/workspace:' in value))
            output = Path(next(value.split(':/output')[0] for value in mounts if value.endswith(':/output')))
            scratch = Path(next(value.split(':/scratch')[0] for value in mounts if value.endswith(':/scratch')))
            if '--check' in argv:
                stale = 'Changed after rendering.' in (source / 'docs/index.md').read_text()
                return subprocess.CompletedProcess(argv, 1 if stale else 0, '{}', '')
            work = scratch / 'private-work'; work.mkdir(mode=0o700); (work / 'intermediate').write_text('private copied input')
            private.append(work)
            site_url = next(line.split(': ', 1)[1] for line in (source / 'mkdocs.yml').read_text().splitlines() if line.startswith('site_url:'))
            (output / 'site').mkdir()
            (output / 'site/index.html').write_text('A local documentation page. ' + site_url + ' data-bijux-header-contract= consumer-override consumer.css bijux-diagram')
            names = ['assets/styles/extra.css', 'assets/javascripts/mermaid-init.js']
            for name in names:
                path = output / 'site' / name; path.parent.mkdir(parents=True, exist_ok=True); path.write_text('bundled')
            return subprocess.CompletedProcess(argv, 0, json.dumps({'schema': 1, 'output': dict.fromkeys(names, 'physical fixture bytes')}), '')
        with tempfile.TemporaryDirectory(dir=artifacts) as directory:
            repository = Path(directory) / 'repository'
            with patch.object(MODULE, '__file__', str(repository / 'v1/tooling/verify_image.py')), \
                 patch.object(MODULE.subprocess, 'run', side_effect=run), patch('sys.argv', ['verify_image.py', inspected, '--bundled']), \
                 contextlib.redirect_stdout(io.StringIO()) as stdout:
                self.assertEqual(MODULE.main(), 0)
            evidence = Path(json.loads(stdout.getvalue())['evidence'])
            self.assertEqual(len(private), 2)
            self.assertTrue(all(not path.is_relative_to(evidence) for path in private))
            self.assertTrue(all(path.stat().st_mode & 0o777 == 0o700 for path in private))
            copied = Path(directory) / 'retained'
            shutil.copytree(evidence, copied)
            for name in ['root.log', 'root-check.log', 'root-stale.log', 'nested.log', 'nested-check.log', 'nested-stale.log',
                         'root-output/receipt.json', 'nested-output/receipt.json', 'root-output/site/index.html', 'nested-output/site/index.html']:
                self.assertEqual((copied / name).read_bytes(), (evidence / name).read_bytes())
            inventory = lambda directory: {path.relative_to(directory).as_posix(): path.read_bytes()
                                           for path in directory.rglob('*') if path.is_file()}
            self.assertEqual(inventory(copied), inventory(evidence))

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
