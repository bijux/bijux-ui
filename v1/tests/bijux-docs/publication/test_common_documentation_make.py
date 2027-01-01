"""Exercise the shared documentation Make targets at their owning source."""
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[3]
DOCS_MAKE = ROOT / 'makes/common/docs.mk'


class CommonDocumentationMake(unittest.TestCase):
    def setUp(self):
        artifacts = ROOT / 'artifacts/qualification/common-documentation-make'
        artifacts.mkdir(parents=True, exist_ok=True)
        scratch = tempfile.TemporaryDirectory(dir=artifacts)
        self.addCleanup(scratch.cleanup)
        self.root = Path(scratch.name)
        (self.root / 'mkdocs.yml').write_text('site_name: Fixture\n')
        self.renderer = self.root / 'renderer'
        self.renderer.write_text(
            f'#!{sys.executable}\nimport pathlib,sys\n'
            "site=pathlib.Path(sys.argv[sys.argv.index('--site-dir')+1])\n"
            "site.mkdir(parents=True,exist_ok=True)\n(site/'built.txt').write_text('built')\n")
        self.renderer.chmod(0o755)
        self.compiler = self.root / 'compiler.py'
        self.compiler.write_text("raise SystemExit('renderer rejected')\n")

    def makefile(self, fields, rules=''):
        (self.root / 'Makefile').write_text(
            f'PROJECT_ROOT := {self.root}\nARTIFACT_ROOT_ABS := {self.root}/artifacts\n'
            f'BIJUX_MAKES_DIR := {ROOT}/makes/common\nBIJUX_MAKE := $(MAKE) --no-print-directory\n'
            'define require_file\ntest -f "$(1)"\nendef\n'
            'define require_tool\ncommand -v "$(1)" >/dev/null\nendef\n'
            'define safe_remove\nrm -rf -- "$(1)"\nendef\n'
            f'{fields}\ninclude {DOCS_MAKE}\n{rules}\n')

    def test_native_renderer_builds_both_documentation_targets(self):
        self.makefile(f'DOCS_RENDERER_PROFILE := native\nDOCS_RUN := {self.renderer}')
        for target, directory in [('docs', 'site'), ('docs-check', 'check-site')]:
            with self.subTest(target=target):
                run = subprocess.run(['make', '--no-print-directory', target], cwd=self.root,
                                     text=True, capture_output=True, timeout=30)
                self.assertEqual(run.returncode, 0, run.stdout + run.stderr)
                self.assertEqual((self.root / 'artifacts/docs' / directory / 'built.txt').read_text(), 'built')

    def test_failed_material_admission_preserves_existing_output(self):
        prior = self.root / 'artifacts/docs/site'
        prior.mkdir(parents=True)
        (prior / 'retained.txt').write_text('previous')
        self.makefile(f'DOCS_RENDERER_PROFILE := bijux-material\nDOCS_PYTHON_RUN := {sys.executable}\n'
                      f'DOCS_MATERIAL_COMPILER := {self.compiler}')
        run = subprocess.run(['make', '--no-print-directory', 'docs'], cwd=self.root,
                             text=True, capture_output=True, timeout=30)
        self.assertNotEqual(run.returncode, 0)
        self.assertIn('renderer rejected', run.stderr)
        self.assertEqual((prior / 'retained.txt').read_text(), 'previous')

    def test_native_renderer_cannot_bypass_managed_shell_ownership(self):
        record = self.root / '.bijux/docs-projection.json'
        record.parent.mkdir()
        record.write_text('{}\n')
        self.makefile(f'DOCS_RENDERER_PROFILE := native\nDOCS_RUN := {self.renderer}')
        run = subprocess.run(['make', '--no-print-directory', 'docs'], cwd=self.root,
                             text=True, capture_output=True, timeout=30)
        self.assertNotEqual(run.returncode, 0)
        self.assertIn('cannot bypass managed Bijux shell ownership', run.stderr)
        self.assertFalse((self.root / 'artifacts/docs/site/built.txt').exists())

    def test_missing_compiler_stops_preparation_and_preserves_output(self):
        prior = self.root / 'artifacts/docs/site'
        prior.mkdir(parents=True)
        (prior / 'retained.txt').write_text('previous')
        self.compiler.unlink()
        self.makefile(f'DOCS_RENDERER_PROFILE := bijux-material\nDOCS_PYTHON_RUN := {sys.executable}\n'
                      f'DOCS_MATERIAL_COMPILER := {self.compiler}\nDOCS_PREPARE_TARGETS := prepare',
                      'prepare:\n\t@touch prepared')
        run = subprocess.run(['make', '--no-print-directory', 'docs'], cwd=self.root,
                             text=True, capture_output=True, timeout=30)
        self.assertNotEqual(run.returncode, 0)
        self.assertIn('missing accepted Material runtime compiler', run.stderr)
        self.assertFalse((self.root / 'prepared').exists())
        self.assertEqual((prior / 'retained.txt').read_text(), 'previous')

    def test_renderer_mutated_by_preparation_preserves_previous_output(self):
        prior = self.root / 'artifacts/docs/site'
        prior.mkdir(parents=True)
        (prior / 'retained.txt').write_text('previous')
        self.compiler.write_text("from pathlib import Path\n"
                                 "if Path('invalid-renderer').exists(): raise SystemExit('renderer invalid')\n")
        self.makefile(f'DOCS_RENDERER_PROFILE := bijux-material\nDOCS_PYTHON_RUN := {sys.executable}\n'
                      f'DOCS_MATERIAL_COMPILER := {self.compiler}\nDOCS_PREPARE_TARGETS := mutate',
                      'mutate:\n\t@touch invalid-renderer')
        run = subprocess.run(['make', '--no-print-directory', 'docs'], cwd=self.root,
                             text=True, capture_output=True, timeout=30)
        self.assertNotEqual(run.returncode, 0)
        self.assertIn('renderer invalid', run.stderr)
        self.assertEqual((prior / 'retained.txt').read_text(), 'previous')

    def test_external_managed_configuration_cannot_use_native_renderer(self):
        external = self.root / 'external'
        (external / '.bijux').mkdir(parents=True)
        (external / '.bijux/docs-projection.json').write_text('{}\n')
        (external / 'mkdocs.yml').write_text('site_name: External\n')
        self.makefile(f'DOCS_RENDERER_PROFILE := native\nDOCS_RUN := {self.renderer}\n'
                      f'DOCS_CONFIG := {external / "mkdocs.yml"}')
        run = subprocess.run(['make', '--no-print-directory', 'docs'], cwd=self.root,
                             text=True, capture_output=True, timeout=30)
        self.assertNotEqual(run.returncode, 0)
        self.assertIn('cannot bypass managed Bijux shell ownership', run.stderr)

    def test_unconfigured_or_unknown_renderer_is_rejected(self):
        for fields in ('', 'DOCS_RENDERER_PROFILE := unknown'):
            with self.subTest(fields=fields):
                self.makefile(fields)
                run = subprocess.run(['make', '--no-print-directory', 'docs-require'], cwd=self.root,
                                     text=True, capture_output=True, timeout=30)
                self.assertNotEqual(run.returncode, 0)
                self.assertIn('must explicitly select', run.stderr)

    def test_source_check_failure_preserves_previous_check_output(self):
        prior = self.root / 'artifacts/docs/check-site'
        prior.mkdir(parents=True)
        (prior / 'retained.txt').write_text('previous')
        self.makefile(f'DOCS_RENDERER_PROFILE := native\nDOCS_RUN := {self.renderer}\n'
                      'DOCS_SOURCE_CHECK_TARGETS := reject', 'reject:\n\t@echo rejected >&2; exit 1')
        run = subprocess.run(['make', '--no-print-directory', 'docs-check'], cwd=self.root,
                             text=True, capture_output=True, timeout=30)
        self.assertNotEqual(run.returncode, 0)
        self.assertIn('rejected', run.stderr)
        self.assertEqual((prior / 'retained.txt').read_text(), 'previous')

    def test_material_renderer_cannot_replace_the_admitted_launcher(self):
        self.makefile('DOCS_RENDERER_PROFILE := bijux-material\nDOCS_RUN := true')
        run = subprocess.run(['make', '--no-print-directory', 'docs'], cwd=self.root,
                             text=True, capture_output=True, timeout=30)
        self.assertNotEqual(run.returncode, 0)
        self.assertIn('DOCS_RUN must equal', run.stderr)

    def test_explicit_historical_compiler_remains_usable(self):
        self.compiler.write_text("import sys\nassert sys.argv[1:] == ['--check']\nprint('admitted')\n")
        self.makefile(f'DOCS_RENDERER_PROFILE := bijux-material\nDOCS_PYTHON_RUN := {sys.executable}\n'
                      f'DOCS_MATERIAL_COMPILER := {self.compiler}')
        run = subprocess.run(['make', '--no-print-directory', 'docs-require'], cwd=self.root,
                             text=True, capture_output=True, timeout=30)
        self.assertEqual(run.returncode, 0, run.stdout + run.stderr)
        self.assertIn('admitted', run.stdout)

    def test_selected_ui_verifier_must_match_its_commit(self):
        ui = self.root / 'ui source'
        compiler = ui / 'v1/shared/bijux-docs/tooling/material/build_runtime.py'
        verifier = ui / 'v1/tooling/verify_source.py'
        compiler.parent.mkdir(parents=True)
        verifier.parent.mkdir(parents=True)
        compiler.write_text("import sys\nassert sys.argv[1:] == ['--check']\nprint('compiler admitted')\n")
        verifier.write_text("import sys\nassert '--commit' in sys.argv\nprint('source verified')\n")
        for args in [('init', '-q'), ('config', 'user.email', 'bijux@example.invalid'),
                     ('config', 'user.name', 'Bijux Tests'), ('add', 'v1'),
                     ('commit', '-qm', 'test: define UI source')]:
            subprocess.run(['git', '-C', str(ui), *args], check=True)
        sha = subprocess.check_output(['git', '-C', str(ui), 'rev-parse', 'HEAD'], text=True).strip()
        self.makefile(f'DOCS_RENDERER_PROFILE := bijux-material\nBIJUX_UI_ROOT := {ui}\nBIJUX_UI_REF := {sha}')
        run = subprocess.run(['make', '--no-print-directory', 'docs-require'], cwd=self.root,
                             text=True, capture_output=True, timeout=30)
        self.assertEqual(run.returncode, 0, run.stdout + run.stderr)
        self.assertIn('source verified', run.stdout)
        verifier.write_text("raise SystemExit('untrusted verifier ran')\n")
        run = subprocess.run(['make', '--no-print-directory', 'docs-require'], cwd=self.root,
                             text=True, capture_output=True, timeout=30)
        self.assertNotEqual(run.returncode, 0)
        self.assertIn('UI source verifier differs', run.stderr)
        self.assertNotIn('untrusted verifier ran', run.stderr)


if __name__ == '__main__':
    unittest.main()
