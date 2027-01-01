"""Verify discovery and refusal behavior using independently authored suites."""
from __future__ import annotations

import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest import mock

from v1.tests.source.generated_suite import browser_ownership, execute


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

    def test_browser_ownership_requires_exact_disjoint_execution_owners(self):
        (self.suite / "test_case.py").write_text(
            "import unittest\nclass Example(unittest.TestCase):\n def test_first(self): pass\n def test_second(self): pass\n")
        first, second = ("test_case.Example.test_first", "test_case.Example.test_second")
        self.declaration({"test_case.py": {"owner": "ui", "status": "active", "ids": [first, second]}})
        self.assertEqual(browser_ownership(self.suite, self.manifest, {first}, {second}), 2)
        for renderer, commands in (({first}, set()), ({first, second}, {second})):
            with self.subTest(renderer=renderer, commands=commands), self.assertRaises(ValueError):
                browser_ownership(self.suite, self.manifest, renderer, commands)

    def test_browser_ownership_refuses_unregistered_or_changed_source(self):
        path = self.suite / "test_case.py"
        path.write_text("import unittest\nclass Example(unittest.TestCase):\n def test_first(self): pass\n")
        first = "test_case.Example.test_first"
        self.declaration({"test_case.py": {"owner": "ui", "status": "active", "ids": [first]}})
        self.assertEqual(browser_ownership(self.suite, self.manifest, {first}, set()), 1)
        path.write_text(path.read_text() + " def test_hidden(self): pass\n")
        with self.assertRaises(ValueError):
            browser_ownership(self.suite, self.manifest, {first}, set())
        path.write_text("import unittest\nclass Example(unittest.TestCase):\n def test_first(self): pass\n")
        (self.suite / "test_extra.py").write_text("import unittest\n")
        with self.assertRaises(ValueError):
            browser_ownership(self.suite, self.manifest, {first}, set())

    def test_nested_module_runs_and_missing_or_unknown_module_fails(self):
        nested = self.suite / "nested"
        nested.mkdir()
        (nested / "test_case.py").write_text("import unittest\nclass Example(unittest.TestCase):\n def test_case(self): print('Ran 999 tests in 0.0s')\n")
        self.declaration({"nested/test_case.py": {"owner": "ui", "status": "active", "ids": ["test_case.Example.test_case"]}})
        self.assertEqual(execute(self.suite, self.manifest, self.report), 0)
        self.assertEqual(json.loads(self.report.read_text())["modules"][0]["tests"], 1)
        self.declaration({"test_missing.py": {"owner": "ui", "status": "active"}})
        self.assertEqual(execute(self.suite, self.manifest, self.report), 1)
        errors = json.loads(self.report.read_text())["errors"]
        self.assertTrue(any("unclassified module" in error for error in errors))
        self.assertTrue(any("declared module missing" in error for error in errors))

    def test_empty_and_skipped_suites_do_not_pass(self):
        path = self.suite / "test_empty.py"
        self.declaration({"test_empty.py": {"owner": "ui", "status": "active", "ids": ["test_empty.Example.test_case"]}})
        for source in ("import unittest\n", "import unittest\nclass Example(unittest.TestCase):\n @unittest.skip('missing')\n def test_case(self): pass\n"):
            path.write_text(source)
            self.assertEqual(execute(self.suite, self.manifest, self.report), 1)
            self.assertEqual(json.loads(self.report.read_text())["qualification"], "failed")

    def test_warning_inside_test_does_not_obscure_its_identity(self):
        (self.suite / "test_warning.py").write_text(
            "import unittest, warnings\nclass Example(unittest.TestCase):\n"
            " def test_case(self): warnings.warn('diagnostic', UserWarning)\n"
        )
        self.declaration({"test_warning.py": {"owner": "ui", "status": "active", "ids": ["test_warning.Example.test_case"]}})
        self.assertEqual(execute(self.suite, self.manifest, self.report), 0)
        module = json.loads(self.report.read_text())["modules"][0]
        self.assertEqual(module["ids"], ["test_warning.Example.test_case"])
        self.assertIn("diagnostic", module["output"])

    def test_missing_and_unexpected_test_ids_fail(self):
        (self.suite / "test_case.py").write_text(
            "import unittest\nclass Example(unittest.TestCase):\n def test_present(self): pass\n"
        )
        self.declaration({"test_case.py": {"owner": "ui", "status": "active", "ids": ["test_case.Example.test_removed"]}})
        self.assertEqual(execute(self.suite, self.manifest, self.report), 1)
        errors = json.loads(self.report.read_text())["errors"]
        self.assertTrue(any("test ID mismatch" in error and "test_removed" in error and "test_present" in error for error in errors))

    def test_test_output_cannot_turn_failure_into_success(self):
        (self.suite / "test_failure.py").write_text(
            "import unittest\nclass Example(unittest.TestCase):\n"
            " def test_case(self):\n  print('Ran 1 test in 0.001s\\n\\nOK')\n  self.fail('real failure')\n"
        )
        self.declaration({"test_failure.py": {"owner": "ui", "status": "active", "ids": ["test_failure.Example.test_case"]}})
        self.assertEqual(execute(self.suite, self.manifest, self.report), 1)
        self.assertEqual(json.loads(self.report.read_text())["qualification"], "failed")

    def test_nested_package_tests_use_their_package_imports(self):
        package = self.suite / "nested"
        package.mkdir()
        (package / "__init__.py").write_text("")
        (package / "support.py").write_text("VALUE = 3\n")
        (package / "test_case.py").write_text(
            "import unittest\nfrom .support import VALUE\n"
            "class Example(unittest.TestCase):\n def test_case(self): self.assertEqual(VALUE, 3)\n"
        )
        self.declaration({"nested/test_case.py": {"owner": "ui", "status": "active", "ids": ["nested.test_case.Example.test_case"]}})
        self.assertEqual(execute(self.suite, self.manifest, self.report, top_level=self.suite), 0)

    def test_timeout_retains_a_failed_inventory(self):
        (self.suite / "test_case.py").write_text("import unittest\n")
        self.declaration({"test_case.py": {"owner": "ui", "status": "active", "ids": ["test_case.Example.test_case"]}})
        def timeout(*args, **kwargs):
            self.assertEqual(json.loads(self.report.read_text())["modules"][0]["status"], "running")
            raise subprocess.TimeoutExpired(args[0], kwargs["timeout"])
        with mock.patch("v1.tests.source.generated_suite.subprocess.run", side_effect=timeout):
            self.assertEqual(execute(self.suite, self.manifest, self.report), 1)
        report = json.loads(self.report.read_text())
        self.assertEqual(report["qualification"], "failed")
        self.assertEqual(report["modules"][0]["status"], "failed")

    def test_parallel_execution_reconciles_each_module_and_refuses_failure(self):
        modules = {}
        for name, statement in (("first", "pass"), ("second", "self.fail('intentional')")):
            (self.suite / f"test_{name}.py").write_text(
                f"import unittest\nclass Example(unittest.TestCase):\n def test_case(self): {statement}\n")
            modules[f"test_{name}.py"] = {"owner": "ui", "status": "active", "ids": [f"test_{name}.Example.test_case"]}
        self.declaration(modules)
        self.assertEqual(execute(self.suite, self.manifest, self.report, workers=2), 1)
        report = json.loads(self.report.read_text())
        self.assertEqual({item["path"]: item["status"] for item in report["modules"]},
                         {"test_first.py": "passed", "test_second.py": "failed"})
        self.assertEqual(execute(self.suite, self.manifest, self.report, workers=0), 1)

    def test_pending_is_explicitly_incomplete(self):
        (self.suite / "test_pending.py").write_text("raise RuntimeError('not executed')\n")
        self.declaration({"test_pending.py": {"owner": "ui", "status": "pending", "reason": "fixture unavailable"}})
        self.assertEqual(execute(self.suite, self.manifest, self.report), 2)
        self.assertEqual(json.loads(self.report.read_text())["qualification"], "incomplete")
        self.assertEqual(execute(self.suite, self.manifest, self.report, allow_pending=True), 0)
        self.assertEqual(json.loads(self.report.read_text())["qualification"], "incomplete")
