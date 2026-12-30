"""Exercise reproducible contributor runtime setup in isolated checkouts."""
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest import mock

from v1.tooling.development import commands, runtime


class DevelopmentRuntimeTests(unittest.TestCase):
    def setUp(self):
        parent = Path(__file__).resolve().parents[3] / "artifacts/v1/development-tests"
        parent.mkdir(parents=True, exist_ok=True)
        self.directory = tempfile.TemporaryDirectory(prefix="checkout with spaces ", dir=parent)
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name)
        for name in ("v1/tests/bijux-docs/package.json", "v1/tests/bijux-docs/package-lock.json",
                     "v1/tests/bijux-docs/generated/requirements.lock.txt"):
            path = self.root / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text("locked\n")

    @staticmethod
    def install(argv, **_kwargs):
        if argv[1:4] == ["-m", "venv", "--without-pip"]:
            binary = Path(argv[4]) / "bin/python"
            binary.parent.mkdir(parents=True)
            binary.write_text("python fixture")
        if argv[0] == "/tools/npm":
            package = Path(argv[argv.index("--prefix") + 1]) / "node_modules/@playwright/test/package.json"
            package.parent.mkdir(parents=True)
            package.write_text("{}")
            (package.parent / "cli.js").write_text("// fixture\n")
        return subprocess.CompletedProcess(argv, 0)

    def test_repeat_setup_reuses_its_runtime_and_preserves_authored_files(self):
        authored = {path: path.read_bytes() for path in (self.root / "v1").rglob("*") if path.is_file()}
        tools = {"node": "/tools/node", "npm": "/tools/npm", "git": "/tools/git", "uv": "/tools/uv"}
        with mock.patch.object(runtime.environment, "check", return_value=tools), \
             mock.patch.object(runtime.subprocess, "run", side_effect=self.install) as invoked:
            first = runtime.setup(self.root)
            second = runtime.setup(self.root)
        self.assertEqual(first, second)
        self.assertEqual(invoked.call_count, 3)
        self.assertEqual(authored, {path: path.read_bytes() for path in (self.root / "v1").rglob("*") if path.is_file()})

    def test_changed_lock_builds_another_runtime_without_deleting_the_previous_one(self):
        tools = {"node": "/tools/node", "npm": "/tools/npm", "git": "/tools/git", "uv": "/tools/uv"}
        with mock.patch.object(runtime.environment, "check", return_value=tools), \
             mock.patch.object(runtime.subprocess, "run", side_effect=self.install):
            first = runtime.setup(self.root)
            _, _, first_env = commands.current(self.root, "browser")
            (self.root / "v1/tests/bijux-docs/package-lock.json").write_text("changed\n")
            second = runtime.setup(self.root)
            _, _, second_env = commands.current(self.root, "browser")
        self.assertNotEqual(first["runtime"], second["runtime"])
        self.assertTrue(Path(first["runtime"]).is_dir())
        self.assertEqual(first_env["PLAYWRIGHT_BROWSERS_PATH"], second_env["PLAYWRIGHT_BROWSERS_PATH"])

    def test_failed_install_does_not_publish_a_runtime(self):
        tools = {"node": "/tools/node", "npm": "/tools/npm", "git": "/tools/git", "uv": "/tools/uv"}
        def fail(argv, **kwargs):
            if argv[0] == "/tools/uv":
                raise subprocess.CalledProcessError(1, argv)
            return self.install(argv, **kwargs)
        with mock.patch.object(runtime.environment, "check", return_value=tools), \
             mock.patch.object(runtime.subprocess, "run", side_effect=fail):
            with self.assertRaises(subprocess.CalledProcessError):
                runtime.setup(self.root)
        self.assertFalse((self.root / "artifacts/v1/development/runtime.json").exists())
        self.assertEqual(list((self.root / "artifacts/v1/development/runtimes").iterdir()), [])

    def test_invalid_state_is_preserved_with_a_clear_error(self):
        path = self.root / "artifacts/v1/development/runtime.json"
        path.parent.mkdir(parents=True)
        path.write_text("not json")
        with mock.patch.object(runtime.environment, "check", return_value={}):
            with self.assertRaisesRegex(runtime.environment.PrerequisiteError, "preserve and inspect"):
                runtime.setup(self.root)
        self.assertEqual(path.read_text(), "not json")

    def test_linked_cache_is_refused_without_touching_its_target(self):
        outside = self.root / "outside"
        outside.mkdir()
        cache = self.root / "artifacts/v1/development/cache"
        cache.parent.mkdir(parents=True)
        cache.symlink_to(outside, target_is_directory=True)
        with mock.patch.object(runtime.environment, "check", return_value={}):
            with self.assertRaisesRegex(runtime.environment.PrerequisiteError, "symbolic link"):
                runtime.setup(self.root)
        self.assertEqual(list(outside.iterdir()), [])


if __name__ == "__main__":
    unittest.main()
