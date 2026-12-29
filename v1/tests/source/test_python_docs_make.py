"""Exercise Python documentation entrypoints against the selected UI source."""
from pathlib import Path
import os
import shutil
import subprocess
import tempfile
import unittest

V1 = Path(__file__).resolve().parents[2]
UI_ROOT = V1.parent


class PythonDocumentationMakeTests(unittest.TestCase):
    def setUp(self):
        artifacts = UI_ROOT / 'artifacts/v1/python-docs-make'
        artifacts.mkdir(parents=True, exist_ok=True)
        self.directory = tempfile.TemporaryDirectory(dir=artifacts)
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name)
        self.source = self.root / 'ui'
        (self.source / 'v1/makes').mkdir(parents=True)
        shutil.copytree(V1 / 'makes/python', self.source / 'v1/makes/python')
        for args in (('init', '-q'), ('config', 'user.name', 'Bijux fixture'),
                     ('config', 'user.email', 'fixture@bijux.invalid'),
                     ('remote', 'add', 'origin', 'https://github.com/bijux/bijux-ui.git'),
                     ('add', 'v1/makes/python'), ('commit', '-qm', 'test(docs): retain make source')):
            subprocess.run(['git', '-C', str(self.source), *args], check=True)
        ref = subprocess.check_output(['git', '-C', str(self.source), 'rev-parse', 'HEAD'], text=True).strip()
        (self.root / 'mkdocs.yml').write_text('site_name: Fixture\n')
        (self.root / 'Makefile').write_text(
            'PROJECT_DIR := $(CURDIR)\n'
            'PROJECT_ARTIFACTS_DIR := $(CURDIR)/artifacts\n'
            'MKDOCS_CFG := $(CURDIR)/mkdocs.yml\n'
            f'include {V1}/makes/python/ci/docs.mk\n'
        )
        self.env = {**os.environ, 'BIJUX_UI_ROOT': str(self.source), 'BIJUX_UI_REF': ref}
        self.env.pop('BIJUX_DOCS_SHARED_DIR', None)

    def make(self, *args, env=None):
        return subprocess.run(['make', *args], cwd=self.root, env=env or self.env,
                              text=True, capture_output=True)

    def test_docs_check_selects_ui_verifier_compiler_and_public_url_guard(self):
        result = self.make('-n', 'docs-check')
        self.assertEqual(result.returncode, 0, result.stderr)
        for path in ('tooling/scripts/verify_bijux_docs_site.sh',
                     'tooling/material/build_runtime.py',
                     'tooling/quality/validate_production_url.py'):
            self.assertIn(str(self.source / 'v1/shared/bijux-docs' / path), result.stdout)

    def test_legacy_source_override_is_refused_before_cleanup(self):
        sentinel = self.root / 'artifacts/docs/site/keep.txt'
        sentinel.parent.mkdir(parents=True)
        sentinel.write_text('retain')
        result = self.make('docs-clean', env={**self.env, 'BIJUX_DOCS_SHARED_DIR': '/unrelated/source'})
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('must identify the selected UI source', result.stderr)
        self.assertEqual(sentinel.read_text(), 'retain')

    def test_modified_make_source_is_refused_before_cleanup(self):
        sentinel = self.root / 'artifacts/docs/site/keep.txt'
        sentinel.parent.mkdir(parents=True)
        sentinel.write_text('retain')
        (self.source / 'v1/makes/python/ci/util.mk').write_text('modified')
        result = self.make('docs-clean')
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('UI Make source differs from its pin', result.stderr)
        self.assertEqual(sentinel.read_text(), 'retain')

    def test_missing_ui_source_is_refused_before_cleanup(self):
        result = self.make('docs-clean', env={**self.env, 'BIJUX_UI_ROOT': ''})
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('BIJUX_UI_ROOT must identify', result.stderr)

    def test_deploy_retains_reviewed_artifact_boundary(self):
        result = self.make('docs-deploy')
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('publish the exact qualified artifact', result.stderr)


if __name__ == '__main__':
    unittest.main()
