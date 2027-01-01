"""Render actual !ENV production defaults through the documentation Make recipes."""
from __future__ import annotations

import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[3]


class DocsPublicOriginMakeTests(unittest.TestCase):
    def setUp(self):
        parent = ROOT.parent / 'artifacts/v1/public-origin'
        parent.mkdir(parents=True, exist_ok=True)
        self.sandbox = tempfile.TemporaryDirectory(dir=parent)
        self.addCleanup(self.sandbox.cleanup)
        self.repo = Path(self.sandbox.name)
        self.ui = self.repo / 'ui'
        (self.ui / 'v1/makes').mkdir(parents=True)
        shutil.copytree(ROOT / 'makes/python', self.ui / 'v1/makes/python')
        validator = self.ui / 'v1/shared/bijux-docs/tooling/quality/validate_production_url.py'
        validator.parent.mkdir(parents=True)
        shutil.copy2(ROOT / 'shared/bijux-docs/tooling/quality/validate_production_url.py', validator)
        for args in (('init', '-q'), ('config', 'user.name', 'Bijux fixture'),
                     ('config', 'user.email', 'fixture@bijux.invalid'),
                     ('remote', 'add', 'origin', 'https://github.com/bijux/bijux-ui.git'),
                     ('add', 'v1/makes/python'), ('commit', '-qm', 'test(docs): retain make source')):
            subprocess.run(['git', '-C', str(self.ui), *args], check=True, capture_output=True)
        ref = subprocess.check_output(['git', '-C', str(self.ui), 'rev-parse', 'HEAD'], text=True).strip()
        self.events = self.repo / 'events.jsonl'
        self.seed = self.repo / 'artifacts/docs/site/index.html'
        self.seed.parent.mkdir(parents=True)
        self.seed.write_text('Existing qualified documentation')
        self.python = self.repo / 'python-renderer'
        compiler = self.repo / 'compiler.py'
        compiler.write_text('')
        verifier = self.repo / 'verifier.sh'
        verifier.write_text('#!/bin/sh\nexit 0\n')
        (self.repo / 'Makefile').write_text(
            'PROJECT_DIR := $(CURDIR)\nPROJECT_ARTIFACTS_DIR := $(CURDIR)/artifacts\n'
            'MKDOCS_CFG := $(CURDIR)/mkdocs.yml\n'
            f'DOCS_PYTHON := {self.python}\nDOCS_SOURCE_VERIFIER := {verifier}\n'
            f'DOCS_MATERIAL_COMPILER := {compiler}\n'
            'DOCS_BUILD_PRE_CLEAN_PATHS := $(CURDIR)/artifacts/docs/site\n'
            'DOCS_CHECK_PRE_CLEAN_PATHS := $(CURDIR)/artifacts/docs/site\n'
            'DOCS_BUILD_PREPARE_TARGETS :=\nDOCS_CHECK_PREPARE_TARGETS :=\n'
            f'include {self.ui}/v1/makes/python/ci/docs.mk\n')
        self.env = {name: value for name, value in os.environ.items()
                    if name != 'SITE_URL' and not name.startswith(('DOCS_', 'ROOT_DOCS_', 'MAKE'))}
        self.env.update(BIJUX_UI_ROOT=str(self.ui), BIJUX_UI_REF=ref,
                        BIJUX_ORIGIN_EVENTS=str(self.events), PYTHONDONTWRITEBYTECODE='1')
        self.url = "https://bijux.io/bijux-core/"
        (self.repo / "docs").mkdir()
        (self.repo / "docs/index.md").write_text("# Public documentation\n\nA real canonical reader page.\n")
        (self.repo / "mkdocs.yml").write_text(
            "site_name: Public origin fixture\nsite_url: !ENV [SITE_URL, '" + self.url + "']\n")
        with (self.repo / "Makefile").open("a") as stream:
            stream.write("DOCS_BUILD_CONFIG_FILE := $(CURDIR)/mkdocs.yml\nDOCS_CHECK_CONFIG_FILE := $(CURDIR)/mkdocs.yml\n")
        # Source/compiler boundaries are controlled fixtures. The actual selected
        # interpreter executes MkDocs; no fixture grants source or runtime approval.
        self.python.write_text("#!" + sys.executable + "\n" + '''import json, os, subprocess, sys
from pathlib import Path
args = sys.argv[1:]
if args and args[0].endswith("validate_production_url.py"):
    raise SystemExit(subprocess.call([sys.executable, *args]))
with Path(os.environ["BIJUX_ORIGIN_EVENTS"]).open("a") as log:
    log.write(json.dumps({"event":"runtime" if args and args[0].endswith("compiler.py") else "renderer", "args":args, "site_url":os.environ.get("SITE_URL")})+"\\n")
if args and args[0].endswith("compiler.py"):
    raise SystemExit(0)
raise SystemExit(subprocess.call([sys.executable, *args]))
''')
        self.python.chmod(0o755)

    def make(self, goal, **variables):
        result = subprocess.run(['make', '--no-print-directory', goal,
                                 *(f'{name}={value}' for name, value in variables.items())],
                                cwd=self.repo, env=self.env, text=True, capture_output=True, timeout=30)
        events = [json.loads(line) for line in self.events.read_text().splitlines()] if self.events.exists() else []
        return result, events

    def render(self, goal="docs-check", **variables):
        result, events = self.make(goal, **variables)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        return self.seed.read_text(), events

    def test_unset_override_renders_authored_canonical_default(self):
        for goal in ("docs", "docs-check"):
            with self.subTest(goal=goal):
                html, events = self.render(goal)
                self.assertIn('rel="canonical" href="' + self.url + '"', html)
                self.assertIsNone(events[-1]["site_url"])

    def test_inherited_empty_override_is_unset_before_actual_render(self):
        self.env["SITE_URL"] = ""
        html, events = self.render()
        self.assertIn('rel="canonical" href="' + self.url + '"', html)
        self.assertIsNone(events[-1]["site_url"])

    def test_explicit_public_override_renders_exact_canonical_origin(self):
        selected = "https://bijux.io/bijux-atlas/"
        html, events = self.render(DOCS_CHECK_SITE_URL=selected)
        self.assertIn('rel="canonical" href="' + selected + '"', html)
        self.assertEqual(events[-1]["site_url"], selected)

    def test_unicode_loopback_origins_reject_before_public_mutation(self):
        for goal, variable in (("docs", "DOCS_BUILD_SITE_URL"), ("docs-check", "DOCS_CHECK_SITE_URL")):
            for host in ("127\u30020.0.1", "127\uff0e0.0.1", "127\uff610.0.1", "\uff10x7f.0.0.1"):
                with self.subTest(goal=goal, host=host):
                    result, events = self.make(goal, **{variable: "https://" + host + "/"})
                    self.assertNotEqual(result.returncode, 0)
                    self.assertIn("local/private/reserved/development hostname", result.stderr)
                    self.assertEqual(events, [])
                    self.assertEqual(self.seed.read_text(), "Existing qualified documentation")

    def test_explicit_invalid_origin_rejects_before_real_render_or_public_mutation(self):
        result, events = self.make("docs-check", DOCS_CHECK_SITE_URL="http://localhost/")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Production site URL", result.stderr)
        self.assertEqual(events, [])
        self.assertEqual(self.seed.read_text(), "Existing qualified documentation")

    def test_missing_origin_validator_preserves_existing_output(self):
        validator = self.ui / 'v1/shared/bijux-docs/tooling/quality/validate_production_url.py'
        validator.unlink()
        for goal in ('docs', 'docs-check'):
            with self.subTest(goal=goal):
                result, events = self.make(goal, DOCS_SITE_URL=self.url)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn('validator is unavailable', result.stderr)
                self.assertEqual(events, [])
                self.assertEqual(self.seed.read_text(), 'Existing qualified documentation')

    def test_non_strict_publication_preserves_existing_output(self):
        for goal in ('docs', 'docs-check'):
            with self.subTest(goal=goal):
                result, events = self.make(goal, DOCS_PUBLICATION_FRAMEWORK='1', DOCS_BUILD_FLAGS='')
                self.assertNotEqual(result.returncode, 0)
                self.assertIn('requires exact --strict', result.stderr)
                self.assertEqual(events, [])
                self.assertEqual(self.seed.read_text(), 'Existing qualified documentation')

    def test_rejected_source_preserves_existing_output(self):
        (self.repo / 'verifier.sh').write_text('#!/bin/sh\nexit 3\n')
        for goal in ('docs', 'docs-check'):
            with self.subTest(goal=goal):
                result, events = self.make(goal, DOCS_SITE_URL=self.url)
                self.assertNotEqual(result.returncode, 0)
                self.assertEqual(events, [])
                self.assertEqual(self.seed.read_text(), 'Existing qualified documentation')

    def test_direct_deployment_refuses_without_mutating_output(self):
        result, events = self.make('docs-deploy')
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('exact qualified artifact', result.stderr)
        self.assertEqual(events, [])
        self.assertEqual(self.seed.read_text(), 'Existing qualified documentation')


if __name__ == "__main__":
    unittest.main()
