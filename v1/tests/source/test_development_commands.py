"""Check source capture and contributor command diagnostics."""
from pathlib import Path
import tempfile
import unittest
from unittest import mock

from v1.tooling.development import commands, environment


class DevelopmentCommandTests(unittest.TestCase):
    def setUp(self):
        parent = Path(__file__).resolve().parents[3] / "artifacts/v1/development-tests"
        parent.mkdir(parents=True, exist_ok=True)
        self.directory = tempfile.TemporaryDirectory(prefix="checkout with spaces ", dir=parent)
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name)

    def test_source_identity_detects_authored_changes_and_excludes_runtime_files(self):
        source = self.root / "v1"
        source.mkdir()
        authored = source / "page.md"
        authored.write_text("first\n")
        initial = commands.source_identity(source)
        cache = source / "node_modules/cache"
        cache.mkdir(parents=True)
        (cache / "data").write_text("ignored runtime")
        self.assertEqual(commands.source_identity(source), initial)
        authored.write_text("second\n")
        self.assertNotEqual(commands.source_identity(source), initial)

    def test_missing_runtime_gives_the_setup_remedy(self):
        with mock.patch.object(commands.environment, "check", return_value={}):
            with self.assertRaisesRegex(environment.PrerequisiteError, "contributor setup"):
                commands.current(self.root, "quick")


if __name__ == "__main__":
    unittest.main()
