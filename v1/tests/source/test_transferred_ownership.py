"""Keep transferred Make responsibilities linked to their execution owners."""
import json
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[3] / "v1/tests/bijux-docs/generated"


class TransferredOwnershipTests(unittest.TestCase):
    def test_each_transferred_case_names_its_owner_and_live_ui_cases(self):
        record = json.loads((ROOT / "transferred-ownership.json").read_text())
        manifest = json.loads((ROOT / "ownership.json").read_text())
        self.assertEqual(record["source_module"], "test_common_renderer_admission.py")
        self.assertEqual(record["std_pull_request"], "https://github.com/bijux/bijux-std/pull/464")
        self.assertEqual(record["std_reviewed_head"], "1d15ffb9e2d4d4df89ae39ce97ce20feef8cbd0b")
        self.assertEqual(record["std_merged_commit"], "f3aaa610e341d7534d61bf370c8d43bb2549fb88")
        self.assertEqual(record["std_hosted_run"], "https://github.com/bijux/bijux-std/actions/runs/52783713104")
        self.assertEqual(len(record["cases"]), 15)
        ui_ids = {case for row in manifest["modules"].values() for case in row.get("ids", [])}
        for name, owners in record["cases"].items():
            with self.subTest(case=name):
                self.assertTrue(name.startswith("test_"))
                self.assertTrue(owners)
                self.assertEqual(len(owners), len(set(owners)))
                self.assertTrue(any(case.startswith("test_documentation_make_boundaries.") for case in owners))
                for case in owners:
                    if not case.startswith("test_documentation_make_boundaries."):
                        self.assertIn(case, ui_ids)


if __name__ == "__main__":
    unittest.main()
