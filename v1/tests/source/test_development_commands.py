"""Check source capture and contributor command diagnostics."""
import json
from pathlib import Path
import subprocess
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

    def test_capture_keeps_read_only_authored_tree_and_writes_only_the_copy(self):
        source = self.root / "v1/tests/bijux-docs"
        source.mkdir(parents=True)
        (source / "page.md").write_text("authored\n")
        (source / "page.md").chmod(0o444)
        for path in (self.root / "v1", self.root / "v1/tests", source):
            path.chmod(0o555)
        try:
            _, copied = commands.capture_source(self.root, {"runtime": str(self.root / "runtime")}, "reader")
            self.assertTrue((copied / "tests/bijux-docs/node_modules").is_symlink())
            self.assertTrue((copied / "tests/bijux-docs/page.md").stat().st_mode & 0o200)
            self.assertEqual((source / "page.md").read_text(), "authored\n")
            self.assertEqual((source / "page.md").stat().st_mode & 0o777, 0o444)
            self.assertFalse((source / "node_modules").exists())
            self.assertEqual(source.stat().st_mode & 0o777, 0o555)
        finally:
            (source / "page.md").chmod(0o644)
            for path in (self.root / "v1", self.root / "v1/tests", source):
                path.chmod(0o755)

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

    def test_full_reader_requires_every_browser_engine(self):
        browsers = self.root / "browsers"
        (browsers / "chromium-1").mkdir(parents=True)
        with self.assertRaisesRegex(environment.PrerequisiteError, "install-browsers"):
            commands.reader(self.root, {}, {}, {"PLAYWRIGHT_BROWSERS_PATH": str(browsers)}, full=True)

    def test_browser_installer_can_select_one_engine_and_system_dependencies(self):
        state = {"runtime": str(self.root / "runtime")}
        with mock.patch.object(commands, "current", return_value=(state, {"node": "/tools/node"}, {})), \
             mock.patch.object(commands.subprocess, "run") as execute:
            commands.install_browsers(self.root, ("chromium",), with_dependencies=True)
        self.assertEqual(execute.call_args.args[0][-3:], ["install", "--with-deps", "chromium"])

    def test_full_runs_both_inventories_and_the_complete_reader_matrix(self):
        state = {"runtime": str(self.root / "runtime")}
        with mock.patch.object(commands, "current", return_value=(state, {}, {})), \
             mock.patch.object(commands, "check_browsers"), \
             mock.patch.object(commands, "quick") as quick, \
             mock.patch.object(commands.subprocess, "run") as execute, \
             mock.patch.object(commands, "reader") as reader:
            commands.full(self.root)
        quick.assert_called_once_with(self.root)
        self.assertEqual(execute.call_count, 2)
        self.assertNotIn("--source", execute.call_args_list[0].args[0])
        self.assertIn("--source", execute.call_args_list[1].args[0])
        self.assertTrue(reader.call_args.kwargs["full"])

    def test_full_rejects_source_changes_before_running_more_checks(self):
        state = {"runtime": str(self.root / "runtime")}
        with mock.patch.object(commands, "current", return_value=(state, {}, {})), \
             mock.patch.object(commands, "check_browsers"), \
             mock.patch.object(commands, "quick"), \
             mock.patch.object(commands, "source_identity", side_effect=["before", "after"]), \
             mock.patch.object(commands.subprocess, "run") as execute:
            with self.assertRaisesRegex(environment.PrerequisiteError, "source changed"):
                commands.full(self.root)
        execute.assert_not_called()

    def test_browser_preflight_names_the_system_dependency_remedy(self):
        browsers = self.root / "browsers"
        (browsers / "chromium-1").mkdir(parents=True)
        failed = subprocess.CompletedProcess([], 1, "", "missing shared library")
        with mock.patch.object(commands.subprocess, "run", return_value=failed):
            with self.assertRaisesRegex(environment.PrerequisiteError, "--with-deps.*missing shared library"):
                commands.check_browsers({"runtime": str(self.root)}, {"node": "/tools/node"},
                                        {"PLAYWRIGHT_BROWSERS_PATH": str(browsers)}, full=False)


if __name__ == "__main__":
    unittest.main()
