"""Check catalogue scheduling, failure propagation and bounded execution."""
from __future__ import annotations

import importlib.util
import os
from pathlib import Path
import tempfile
import time
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[4]
SPEC = importlib.util.spec_from_file_location(
    "catalogue_group_runner", ROOT / "v1/tests/bijux-docs/catalogue/run_groups.py"
)
RUNNER = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(RUNNER)


class CatalogueGroupRunnerTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory(dir=ROOT / "artifacts")
        self.addCleanup(directory.cleanup)
        self.output = Path(directory.name) / "output"
        self.python = Path(directory.name) / "fixture-python"
        self.python.write_text(
            "#!/usr/bin/env python3\n"
            "import os, sys, time\n"
            "group = sys.argv[sys.argv.index('--group') + 1]\n"
            "operation = sys.argv[sys.argv.index('--group') - 1]\n"
            "print(group, operation, flush=True)\n"
            "if os.environ.get('FIXTURE_SPAWN_GROUP') == group:\n"
            "    import subprocess\n"
            "    code = 'import pathlib, signal, time; signal.signal(signal.SIGTERM, signal.SIG_IGN); time.sleep(1.5); pathlib.Path(' + repr(os.environ['FIXTURE_MARKER']) + ').write_text(\"survived\")'\n"
            "    subprocess.Popen([sys.executable, '-c', code])\n"
            "    time.sleep(30)\n"
            "if os.environ.get('FIXTURE_SLEEP_GROUP') == group: time.sleep(30)\n"
            "if os.environ.get('FIXTURE_FAIL_GROUP') == group and operation == 'run': sys.exit(4)\n"
        )
        self.python.chmod(0o755)

    def test_every_group_runs_and_verifies_with_its_own_log(self):
        self.assertTrue(RUNNER.run_all(self.python, self.output))
        for group in RUNNER.GROUPS:
            log = (self.output / "logs" / (group + ".log")).read_text()
            self.assertIn(group + " run", log)
            self.assertIn(group + " verify", log)

    def test_group_failure_is_not_hidden_and_other_groups_finish(self):
        with patch.dict(os.environ, {"FIXTURE_FAIL_GROUP": "renderer"}):
            self.assertFalse(RUNNER.run_all(self.python, self.output))
        for group in RUNNER.GROUPS:
            log = (self.output / "logs" / (group + ".log")).read_text()
            self.assertIn(group + " run", log)
            if group == "renderer":
                self.assertIn("exited 4", log)
                self.assertNotIn(group + " verify", log)
            else:
                self.assertIn(group + " verify", log)

    def test_group_timeout_stops_its_process_and_records_failure(self):
        (self.output / "logs").mkdir(parents=True)
        with patch.dict(os.environ, {"FIXTURE_SLEEP_GROUP": "source"}):
            started = time.monotonic()
            self.assertFalse(RUNNER.run_group(self.python, self.output, "source", timeout=0.2))
        self.assertLess(time.monotonic() - started, 6)
        self.assertIn("exceeded", (self.output / "logs/source.log").read_text())

    def test_timeout_stops_descendants_that_ignore_termination(self):
        (self.output / "logs").mkdir(parents=True)
        marker = self.output / "surviving-child"
        with patch.dict(os.environ, {"FIXTURE_SPAWN_GROUP": "source", "FIXTURE_MARKER": str(marker)}):
            self.assertFalse(RUNNER.run_group(self.python, self.output, "source", timeout=0.5))
        time.sleep(1.7)
        self.assertFalse(marker.exists())

    def test_existing_group_evidence_is_preserved_before_any_group_starts(self):
        (self.output / "logs").mkdir(parents=True)
        prior = self.output / "logs/source.log"
        prior.write_text("preserved evidence")
        with self.assertRaisesRegex(ValueError, "Preserve existing"):
            RUNNER.run_all(self.python, self.output)
        self.assertEqual(prior.read_text(), "preserved evidence")
        self.assertFalse((self.output / "logs/renderer.log").exists())

    def test_linked_log_is_not_overwritten(self):
        (self.output / "logs").mkdir(parents=True)
        target = self.output / "preserved"
        target.write_text("user data")
        (self.output / "logs/source.log").symlink_to(target)
        with self.assertRaisesRegex(ValueError, "ordinary file"):
            RUNNER.run_group(self.python, self.output, "source")
        self.assertEqual(target.read_text(), "user data")


if __name__ == "__main__":
    unittest.main()
