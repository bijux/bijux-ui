"""Verify contributor prerequisite failures without modifying authored files."""
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest import mock

from v1.tooling.development import environment


class DevelopmentEnvironmentTests(unittest.TestCase):
    def setUp(self):
        parent = Path(__file__).resolve().parents[3] / "artifacts/v1/development-tests"
        parent.mkdir(parents=True, exist_ok=True)
        self.directory = tempfile.TemporaryDirectory(prefix="checkout with spaces ", dir=parent)
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name)
        for name in ("v1/tests/bijux-docs/package-lock.json", "v1/tests/bijux-docs/generated/requirements.lock.txt"):
            path = self.root / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text("locked\n")

    def test_missing_tool_names_the_installation_remedy(self):
        with mock.patch.object(environment.shutil, "which", return_value=None):
            with self.assertRaisesRegex(environment.PrerequisiteError, "node is required; install Node 24.21.0"):
                environment.executable("node", "install Node 24.21.0")

    def test_version_check_rejects_a_different_or_broken_tool(self):
        for result in (subprocess.CompletedProcess([], 0, "v24.20.0\n", ""),
                       subprocess.CompletedProcess([], 1, "", "tool failed")):
            with self.subTest(result=result), mock.patch.object(environment.subprocess, "run", return_value=result):
                with self.assertRaisesRegex(environment.PrerequisiteError, "24.21.0 is required"):
                    environment.version("/tools/node", "24.21.0", "Select Node.")

    def test_missing_lock_is_reported_without_touching_the_checkout(self):
        lock = self.root / "v1/tests/bijux-docs/package-lock.json"
        lock.unlink()
        with mock.patch.object(environment.sys, "version_info", (3, 13, 18)), \
             mock.patch.object(environment.shutil, "which", side_effect=lambda name: "/tools/" + name), \
             mock.patch.object(environment, "version"):
            with self.assertRaisesRegex(environment.PrerequisiteError, "package-lock.json"):
                environment.check("quick", self.root)
        self.assertFalse(lock.exists())

    def test_full_reports_a_missing_psych_library(self):
        failure = subprocess.CompletedProcess([], 1, "", "cannot load psych")
        with mock.patch.object(environment.sys, "version_info", (3, 13, 18)), \
             mock.patch.object(environment.shutil, "which", side_effect=lambda name: "/tools/" + name), \
             mock.patch.object(environment, "version"), \
             mock.patch.object(environment.subprocess, "run", return_value=failure):
            with self.assertRaisesRegex(environment.PrerequisiteError, "Ruby Psych"):
                environment.check("full", self.root)

    def test_full_reports_missing_make_before_running_checks(self):
        def locate(name):
            return None if name == "make" else "/tools/" + name

        with mock.patch.object(environment.sys, "version_info", (3, 13, 18)), \
             mock.patch.object(environment.shutil, "which", side_effect=locate):
            with self.assertRaisesRegex(environment.PrerequisiteError, "make is required; install GNU Make"):
                environment.check("full", self.root)


if __name__ == "__main__":
    unittest.main()
