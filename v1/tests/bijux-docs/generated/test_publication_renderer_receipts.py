"""Qualify installed renderer receipts inside the admitted fixture environment."""
import json
import os
from pathlib import Path
import subprocess
import sys
import unittest

import v1.tests.source.test_publication_ui_authority as authority


class PublicationRendererReceiptTests(unittest.TestCase):
    def setUp(self):
        # The existing UI checkpoint fixture uses local Git objects and a stubbed
        # fetch; it tests identity handling, not remote publication authority.
        authority.UiCheckpointTests.setUp(self)
        self.url = 'https://bijux.io/bijux-core/'
        (self.root / 'docs').mkdir()
        (self.root / 'docs/index.md').write_text('# Fixture\n')
        (self.root / 'mkdocs.yml').write_text(
            f"site_name: Fixture\nsite_url: !ENV [SITE_URL, '{self.url}']\ntheme:\n  name: material\n  font: false\n")
        authority.git(self.root, 'add', 'docs', 'mkdocs.yml')
        authority.git(self.root, 'commit', '-qm', 'test(docs): retain renderer input')
        self.consumer_sha = authority.git(self.root, 'rev-parse', 'HEAD')
        site = self.root / 'artifacts/docs/site'
        site.mkdir(parents=True, exist_ok=True)
        (site / 'index.html').write_text('<html><body>Fixture</body></html>')
        self.source = self.identity.source_checkpoint(
            self.root, self.consumer_sha, 'artifacts/ui', self.url,
            'artifacts/docs/site', 'build', 'verify', standard_pin='ui')
        self.paths = {'source': 'artifacts/website-security/source.json'}
        source = self.root / self.paths['source']
        source.parent.mkdir(parents=True, exist_ok=True)
        source.write_text(json.dumps(self.source))

    def test_actual_renderer_config_environment_is_bound_and_candidate_is_explicit(self):
        runtime = Path(sys.executable)
        self.assertTrue(runtime.exists(), "Prepare the actual docs toolchain: make ui-test-install-docs")
        report = "artifacts/website-security/local-build.json"
        command = [str(runtime), str(self.ui / "v1/shared/bijux-docs/security/build_identity.py")]
        env = dict(os.environ, SITE_URL=self.url)
        env.pop("DOCS_SOURCE_IDENTITY", None)
        started = subprocess.run(command + ["begin", "--config", "mkdocs.yml", "--site-dir", "artifacts/docs/site",
                                            "--site-url", "", "--output", report], cwd=self.root, env=env, text=True, capture_output=True)
        self.assertEqual(started.returncode, 0, started.stderr)
        data = json.loads((self.root / report).read_text())
        self.assertTrue(data["verification_only"])
        self.assertEqual(data["site_url"], self.url)
        self.assertEqual(data["renderer"]["packages"]["mkdocs-material"], "9.7.7")
        changed = subprocess.run(command + ["finish", "--receipt", report], cwd=self.root,
                                 env=env | {"SITE_URL": "https://bijux.io/changed/"}, text=True, capture_output=True)
        self.assertNotEqual(changed.returncode, 0)
        self.assertIn("resolved renderer configuration/environment changed", changed.stderr)
        finished = subprocess.run(command + ["finish", "--receipt", report], cwd=self.root, env=env, text=True, capture_output=True)
        self.assertEqual(finished.returncode, 0, finished.stderr)

    def test_ignored_renderer_source_rejected_by_actual_builder(self):
        runtime = Path(sys.executable)
        self.assertTrue(runtime.exists(), "Prepare the actual docs toolchain: make ui-test-install-docs")
        (self.root / ".git/info/exclude").write_text("ignored.md\n")
        (self.root / "docs/ignored.md").write_text("unreviewed renderer input")
        command = [str(runtime), str(self.ui / "v1/shared/bijux-docs/security/build_identity.py"), "begin", "--config", "mkdocs.yml",
                   "--site-dir", "artifacts/docs/site", "--site-url", self.url,
                   "--source-checkpoint", self.paths["source"], "--output", "artifacts/website-security/build.json"]
        result = subprocess.run(command, cwd=self.root, env=dict(os.environ, SITE_URL=self.url),
                                text=True, capture_output=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("ignored renderer source cannot be attributed", result.stderr)
