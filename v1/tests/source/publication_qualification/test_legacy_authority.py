"""Exercise the legacy docs authority with a real local Git source.

The fixture helpers model only the guard and digest interfaces. Std's actual
source verifier is qualified separately by Std's own contract suite.
"""
from __future__ import annotations

import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

from v1.tests.source.publication_qualification import test_source_projection as projection_fixture

ROOT = Path(__file__).resolve().parents[4]
AUTHORITY = ROOT / "v1/shared/bijux-docs/tooling/scripts/docs_source_authority.sh"


class LegacyDocumentationAuthorityTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory(dir=ROOT / "artifacts")
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.projection = projection_fixture.DocsSourceProjectionTests(methodName="runTest")
        self.projection.setUp()
        self.addCleanup(self.projection.doCleanups)
        self.projection.prepare_sync()
        self.consumer = self.projection.repo
        self.shared = self.projection.shared
        self.local_makes = self.shared.parent / "bijux-makes-py"
        self.upstream = self.root / "upstream"
        self.upstream.mkdir()
        shutil.copytree(self.shared.parent, self.upstream / "shared")
        self.git(self.upstream, "init", "-q")
        self.git(self.upstream, "config", "user.name", "Bijux fixture")
        self.git(self.upstream, "config", "user.email", "fixture@bijux.invalid")
        self.git(self.upstream, "add", "shared")
        self.git(self.upstream, "commit", "-qm", "test(docs): retain local authority")
        self.sha = self.git(self.upstream, "rev-parse", "HEAD").stdout.strip()
        self.checkout = self.root / "fetched-authority"
        self.git(self.root, "clone", "-q", str(self.upstream), str(self.checkout))
        pin = self.consumer / ".github/standards/bijux-std.sha"
        pin.parent.mkdir(parents=True, exist_ok=True)
        pin.write_text(self.sha + "\n")
        checks = self.shared.parent / "bijux-checks/scripts"
        checks.mkdir(parents=True)
        (checks / "verify-accepted-source.sh").write_text(
            'set -eu\n'
            'test "$(git -C "$1" rev-parse HEAD)" = "$2"\n'
            'test -z "$(git -C "$1" status --porcelain --untracked-files=all)"\n'
        )
        hasher = self.root / "fixture_digest.py"
        hasher.write_text(
            "import hashlib, pathlib, sys\n"
            "root = pathlib.Path(sys.argv[1])\n"
            "digest = hashlib.sha256()\n"
            "for path in sorted(p for p in root.rglob('*') if p.is_file()):\n"
            "    name = path.relative_to(root).as_posix().encode()\n"
            "    body = path.read_bytes()\n"
            "    digest.update(len(name).to_bytes(8, 'big') + name + len(body).to_bytes(8, 'big') + body)\n"
            "print(digest.hexdigest())\n"
        )
        (checks / "directory-tree-sha256.sh").write_text(
            'set -eu\nexec "$FIXTURE_PYTHON" "$FIXTURE_HASHER" "$1"\n'
        )
        self.environment = {
            **os.environ,
            "BIJUX_STD_LOCAL_VERIFY": "0",
            "BIJUX_STD_ALLOW_LOCAL_SOURCE": "1",
            "BIJUX_STD_ROOT": str(self.checkout),
            "BIJUX_STD_REF": self.sha,
            "FIXTURE_PYTHON": sys.executable,
            "FIXTURE_HASHER": str(hasher),
        }

    @staticmethod
    def git(root, *arguments):
        return subprocess.run(["git", "-C", str(root), *arguments], check=True, text=True, capture_output=True)

    def verify(self):
        script = (
            'set -euo pipefail\nsource "$1"\nverify_docs_authority "$2" "$3"\n'
            'printf "mode=%s sha=%s origin=%s\\n" "$BIJUX_DOCS_SOURCE_MODE" '
            '"${BIJUX_DOCS_SOURCE_SHA-unset}" "${BIJUX_DOCS_SOURCE_ORIGIN-unset}"\n'
        )
        return subprocess.run(
            ["bash", "-c", script, "authority-test", str(AUTHORITY), str(self.consumer), str(self.shared)],
            env=self.environment, capture_output=True, text=True, check=False,
        )

    def test_independently_cloned_local_source_keeps_local_verification_provenance(self):
        result = self.verify()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("mode=local-verification sha=unset origin=unset", result.stdout)
        result = self.projection.run_sync(**self.environment)
        self.assertEqual(result.returncode, 0, result.stderr)
        ownership = json.loads(self.projection.ownership().read_text())
        self.assertEqual(ownership["source"], {"mode": "local-verification", "sha": None, "origin": None})
        self.assertEqual(self.git(self.checkout, "rev-parse", "HEAD").stdout.strip(), self.sha)

    def test_changed_local_make_profile_is_rejected_before_consumer_mutation(self):
        valid = self.verify()
        self.assertEqual(valid.returncode, 0, valid.stderr)
        (self.local_makes / "ci/docs.mk").write_text("different local profile\n")
        before = self.projection.snapshot()
        result = self.projection.run_sync(**self.environment)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("local shared Python Make profiles differ", result.stderr)
        self.assertEqual(self.projection.snapshot(), before)

    def test_dirty_fetched_authority_is_rejected_before_consumer_mutation(self):
        before = self.projection.snapshot()
        (self.checkout / "shared/bijux-docs/styles/extra.css").write_text("uncommitted authority\n")
        result = self.projection.run_sync(**self.environment)
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(self.projection.snapshot(), before)


if __name__ == "__main__":
    unittest.main()
