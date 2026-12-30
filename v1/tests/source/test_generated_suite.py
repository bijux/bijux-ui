"""Verify discovery and refusal behavior using independently authored suites."""
from __future__ import annotations

import json
from pathlib import Path
import tempfile
import unittest

from v1.tests.source.generated_suite import execute


class GeneratedSuiteTests(unittest.TestCase):
    def setUp(self):
        parent = Path(__file__).resolve().parents[3] / "artifacts/v1/generated-suite-tests"
        parent.mkdir(parents=True, exist_ok=True)
        self.directory = tempfile.TemporaryDirectory(dir=parent)
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name)
        self.suite = self.root / "suite"
        self.suite.mkdir()
        self.manifest = self.root / "ownership.json"
        self.report = self.root / "report.json"

    def declaration(self, modules):
        self.manifest.write_text(json.dumps({"schema": 1, "modules": modules}))

    def test_nested_module_runs_and_missing_or_unknown_module_fails(self):
        nested = self.suite / "nested"
        nested.mkdir()
        (nested / "test_case.py").write_text("import unittest\nclass Example(unittest.TestCase):\n def test_case(self): print('Ran 999 tests in 0.0s')\n")
        self.declaration({"nested/test_case.py": {"owner": "ui", "status": "active"}})
        self.assertEqual(execute(self.suite, self.manifest, self.report), 0)
        self.assertEqual(json.loads(self.report.read_text())["modules"][0]["tests"], 1)
        self.declaration({"test_missing.py": {"owner": "ui", "status": "active"}})
        self.assertEqual(execute(self.suite, self.manifest, self.report), 1)
        errors = json.loads(self.report.read_text())["errors"]
        self.assertTrue(any("unclassified module" in error for error in errors))
        self.assertTrue(any("declared module missing" in error for error in errors))

    def test_empty_and_skipped_suites_do_not_pass(self):
        path = self.suite / "test_empty.py"
        self.declaration({"test_empty.py": {"owner": "ui", "status": "active"}})
        for source in ("import unittest\n", "import unittest\nclass Example(unittest.TestCase):\n @unittest.skip('missing')\n def test_case(self): pass\n"):
            path.write_text(source)
            self.assertEqual(execute(self.suite, self.manifest, self.report), 1)
            self.assertEqual(json.loads(self.report.read_text())["qualification"], "failed")

    def test_warning_inside_test_does_not_obscure_its_identity(self):
        (self.suite / "test_warning.py").write_text(
            "import unittest, warnings\nclass Example(unittest.TestCase):\n"
            " def test_case(self): warnings.warn('diagnostic', UserWarning)\n"
        )
        self.declaration({"test_warning.py": {"owner": "ui", "status": "active"}})
        self.assertEqual(execute(self.suite, self.manifest, self.report), 0)
        module = json.loads(self.report.read_text())["modules"][0]
        self.assertEqual(module["ids"], ["test_warning.Example.test_case"])
        self.assertIn("diagnostic", module["output"])

    def test_pending_is_explicitly_incomplete(self):
        (self.suite / "test_pending.py").write_text("raise RuntimeError('not executed')\n")
        self.declaration({"test_pending.py": {"owner": "ui", "status": "pending", "reason": "fixture unavailable"}})
        self.assertEqual(execute(self.suite, self.manifest, self.report), 2)
        self.assertEqual(json.loads(self.report.read_text())["qualification"], "incomplete")
        self.assertEqual(execute(self.suite, self.manifest, self.report, allow_pending=True), 0)
        self.assertEqual(json.loads(self.report.read_text())["qualification"], "incomplete")
