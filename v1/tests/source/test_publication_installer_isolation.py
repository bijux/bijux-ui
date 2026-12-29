"""Exercise the installer entrypoint with isolated simulated executables.

The fake interpreter and uv inspect process arguments and environment; this is
not an actual renderer admission or a replacement for the Linux profile test.
"""
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

V1 = Path(__file__).resolve().parents[2]
INSTALLER = V1 / 'shared/bijux-docs/tooling/security/install_publication_renderer.py'


class InstallerIsolationTests(unittest.TestCase):
    def test_consumer_and_ambient_uv_constraints_do_not_enter_recipe(self):
        artifacts = V1.parent / 'artifacts/v1/installer-isolation'
        artifacts.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=artifacts) as temporary:
            root = Path(temporary)
            (root / 'pyproject.toml').write_text('[tool.uv]\nconstraint-dependencies = ["certifi>=2026.10.19"]\n')
            (root / 'constraints.txt').write_text('certifi==0\n')
            (root / 'overrides.txt').write_text('certifi==0\n')
            binary = root / 'bin'
            binary.mkdir()
            fake_python = binary / 'publication-python'
            fake_python.write_text(f'''#!{sys.executable}
import json,os,pathlib,shutil,sys
if sys.argv[1:3] == ['-m', 'venv']:
    executable = pathlib.Path(sys.argv[-1]) / 'bin/python'
    executable.parent.mkdir(parents=True)
    shutil.copyfile(__file__, executable)
    executable.chmod(0o755)
elif 'platform.system()' in sys.argv[2]:
    print(json.dumps(['Linux', 'x86_64', '3.11.17', 'cpython']))
else:
    print(json.dumps({{'profile_id': 'linux-history-publication'}}))
''')
            fake_python.chmod(0o755)
            uv = binary / 'uv'
            uv.write_text(f'''#!{sys.executable}
import json,os,pathlib,sys
for name in os.environ:
    if (name.startswith('UV_') and name not in {{'UV_NO_CONFIG','UV_PYTHON_DOWNLOADS','UV_CACHE_DIR'}}) or name.startswith('PIP_'):
        raise SystemExit('ambient installer setting reached uv: ' + name)
if os.environ.get('UV_NO_CONFIG') != '1':
    raise SystemExit('project configuration was not isolated')
if sys.argv[1:] == ['--version']:
    print('uv 0.11.17')
    raise SystemExit(0)
with pathlib.Path('uv-calls.jsonl').open('a') as output:
    output.write(json.dumps(sys.argv[1:]) + '\\n')
''')
            uv.chmod(0o755)
            environment = dict(os.environ, PATH=str(binary) + os.pathsep + os.environ.get('PATH', ''),
                UV_CONSTRAINT=str(root / 'constraints.txt'), UV_OVERRIDE=str(root / 'overrides.txt'),
                UV_CONFIG_FILE=str(root / 'pyproject.toml'), UV_NO_CONFIG='0', PIP_CONSTRAINT=str(root / 'constraints.txt'),
                PYTHONDONTWRITEBYTECODE='1')
            result = subprocess.run([sys.executable, '-B', str(INSTALLER), '--recipe', 'history',
                '--python', str(fake_python)], cwd=root, env=environment, capture_output=True, text=True)
            self.assertEqual(result.returncode, 0, result.stderr)
            calls = [json.loads(line) for line in (root / 'uv-calls.jsonl').read_text().splitlines()]
            self.assertEqual(len(calls), 2)
            self.assertEqual(calls[0][:2], ['pip', 'install'])
            self.assertTrue({'--require-hashes', '--no-deps', '--only-binary', '--requirement'} <= set(calls[0]))
            self.assertEqual(calls[1][:2], ['pip', 'check'])
            self.assertTrue((root / 'artifacts/docs/publication/python-admission.json').is_file())


    def test_source_wheel_builder_isolates_the_same_uv_environment(self):
        path = V1 / 'shared/bijux-docs/tooling/security/build_publication_wheels.py'
        spec = importlib.util.spec_from_file_location('wheel_builder_isolation', path)
        builder = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(builder)
        artifacts = V1.parent / 'artifacts/v1/installer-isolation'
        artifacts.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=artifacts) as temporary:
            root = Path(temporary)
            observed = {}
            class Captured(Exception):
                pass
            def output(args, **kwargs):
                if args[:2] == ['git', 'rev-parse']:
                    return str(root)
                return json.dumps(['3.11.17', 'Linux', 'x86_64'])
            def run(args, **kwargs):
                observed.update(kwargs['env'])
                raise Captured()
            env = {'UV_CONSTRAINT': '/outside/constraint', 'UV_OVERRIDE': '/outside/override',
                   'UV_CONFIG_FILE': '/outside/config', 'PIP_CONSTRAINT': '/outside/pip', 'UV_NO_CONFIG': '0'}
            with patch.dict(os.environ, env), patch.object(builder.subprocess, 'check_output', side_effect=output), \
                    patch.object(builder.subprocess, 'run', side_effect=run):
                with self.assertRaises(Captured):
                    builder.build('/qualified/python', 'artifacts/builder')
            self.assertEqual(observed['UV_NO_CONFIG'], '1')
            self.assertEqual(observed['UV_PYTHON_DOWNLOADS'], 'never')
            for name in env:
                if name != 'UV_NO_CONFIG':
                    self.assertNotIn(name, observed)


if __name__ == '__main__':
    unittest.main()
