"""Check source capture and contributor command diagnostics."""
import json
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

    def reader_fixture(self):
        source = self.root / "v1"
        source.mkdir(exist_ok=True)
        (source / "page.md").write_text("authored\n")
        run = self.root / "artifacts/v1/development/runs/reader-fixture"
        generated = run / "generated"
        generated.mkdir(parents=True)
        (generated / "index.html").write_text("generated\n")
        (run / "source.json").write_text(json.dumps({"schema": 1, "v1_sha256": commands.source_identity(source)}))
        (run / "cleanup.json").write_text(json.dumps({"schema": 1, "generated_sha256": commands.tree_identity(generated)}))
        (run / "browser").mkdir()
        (run / "browser/junit.xml").write_text("evidence\n")
        return run

    def test_clean_removes_only_unchanged_regenerable_site_and_keeps_evidence(self):
        run = self.reader_fixture()
        self.assertEqual(commands.clean(self.root), (1, 0))
        self.assertFalse((run / "generated").exists())
        self.assertEqual((run / "browser/junit.xml").read_text(), "evidence\n")
        self.assertTrue((run / "source.json").exists())

    def test_clean_preserves_changed_output_or_changed_source(self):
        run = self.reader_fixture()
        (run / "generated/unowned.txt").write_text("keep\n")
        self.assertEqual(commands.clean(self.root), (0, 1))
        self.assertTrue((run / "generated/unowned.txt").is_file())
        (run / "generated/unowned.txt").unlink()
        (self.root / "v1/page.md").write_text("changed\n")
        self.assertEqual(commands.clean(self.root), (0, 1))
        self.assertTrue((run / "generated/index.html").is_file())

    def test_operation_lock_rejects_a_concurrent_command(self):
        with commands.operation_lock(self.root):
            with self.assertRaisesRegex(environment.PrerequisiteError, "Another contributor command"):
                with commands.operation_lock(self.root):
                    pass


if __name__ == "__main__":
    unittest.main()
