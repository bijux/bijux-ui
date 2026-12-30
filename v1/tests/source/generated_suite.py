"""Discover and execute explicitly owned generated MkDocs test modules."""
from __future__ import annotations

import argparse
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


class InventoryResult(unittest.TextTestResult):
    """Record test identities independently of test and warning output."""

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.ids = []

    def startTest(self, test):
        self.ids.append(test.id())
        super().startTest(test)


def run_module(path: Path, result_path: Path, top_level: Path | None = None) -> int:
    sys.path.insert(0, str(Path(__file__).resolve().parents[3]))
    suite = unittest.defaultTestLoader.discover(str(path.parent), pattern=path.name,
                                                top_level_dir=str(top_level) if top_level else None)
    result = unittest.TextTestRunner(verbosity=2, resultclass=InventoryResult).run(suite)
    result_path.write_text(json.dumps({"ids": result.ids, "skipped": len(result.skipped),
                                       "expected_failures": len(result.expectedFailures),
                                       "successful": result.wasSuccessful()}))
    return 0 if result.wasSuccessful() else 1


def execute(root: Path, manifest: Path, report: Path, allow_pending: bool = False,
            top_level: Path | None = None) -> int:
    result = {"schema": 1, "qualification": "running", "modules": [], "errors": []}
    report.parent.mkdir(parents=True, exist_ok=True)

    def retain():
        report.write_text(json.dumps(result, indent=2) + "\n")

    retain()
    try:
        declared = json.loads(manifest.read_text())
        if not isinstance(declared, dict) or declared.get("schema") != 1 or not isinstance(declared.get("modules"), dict):
            raise ValueError("invalid generated-test ownership manifest")
        modules = declared["modules"]
        actual = {p.relative_to(root).as_posix() for p in root.rglob("test_*.py") if p.is_file()}
        if not actual:
            result["errors"].append("no generated test modules discovered")
        for missing in sorted(set(modules) - actual):
            result["errors"].append(f"declared module missing: {missing}")
        for unknown in sorted(actual - set(modules)):
            result["errors"].append(f"unclassified module: {unknown}")
        for name in sorted(actual & set(modules)):
            item = modules[name]
            if not isinstance(item, dict) or item.get("owner") != "ui" or item.get("status") not in ("active", "pending"):
                result["errors"].append(f"invalid ownership: {name}")
                continue
            if item["status"] == "pending":
                if not isinstance(item.get("reason"), str) or not item["reason"].strip():
                    result["errors"].append(f"pending module has no reason: {name}")
                result["modules"].append({"path": name, "status": "pending", "reason": item.get("reason")})
                continue
            expected = item.get("ids")
            if (not isinstance(expected, list) or not expected
                    or not all(isinstance(test_id, str) and test_id for test_id in expected)
                    or len(expected) != len(set(expected))):
                result["errors"].append(f"invalid expected test IDs: {name}")
                continue
            path = root / name
            result["modules"].append({"path": name, "status": "running"})
            retain()
            with tempfile.TemporaryDirectory(dir=report.parent) as directory:
                result_path = Path(directory) / "result.json"
                try:
                    proc = subprocess.run(
                        [sys.executable, "-B", str(Path(__file__).resolve()), "--worker", str(path), str(result_path),
                         *([str(top_level)] if top_level else [])],
                        capture_output=True, text=True, check=False, timeout=600,
                    )
                except subprocess.TimeoutExpired:
                    result["modules"][-1] = {"path": name, "status": "failed", "tests": 0, "ids": [], "output": "Test module exceeded 600 seconds"}
                    result["errors"].append(f"generated test module timed out: {name}")
                    retain()
                    continue
                try:
                    observed = json.loads(result_path.read_text())
                except (OSError, ValueError):
                    observed = {}
            output = proc.stdout + proc.stderr
            ids = observed.get("ids", [])
            passed = (proc.returncode == 0 and observed.get("successful") is True
                      and observed.get("skipped") == 0 and observed.get("expected_failures") == 0
                      and isinstance(ids, list)
                      and len(ids) > 0 and len(ids) == len(set(ids))
                      and set(ids) == set(expected))
            result["modules"][-1] = {"path": name, "status": "passed" if passed else "failed", "tests": len(ids), "ids": ids, "output": output}
            if set(ids) != set(expected):
                result["errors"].append(f"test ID mismatch in {name}: missing {sorted(set(expected) - set(ids))}; unexpected {sorted(set(ids) - set(expected))}")
            if not passed:
                result["errors"].append(f"generated test module failed, skipped or collected no tests: {name}")
            retain()
        pending = any(item["status"] == "pending" for item in result["modules"])
        result["qualification"] = "failed" if result["errors"] else "incomplete" if pending else "complete"
    except (OSError, ValueError, TypeError) as error:
        result["errors"].append(str(error))
        result["qualification"] = "failed"
    report.parent.mkdir(parents=True, exist_ok=True)
    report.write_text(json.dumps(result, indent=2) + "\n")
    print(f"Generated test qualification: {result['qualification']}; report: {report}")
    return 1 if result["errors"] else 2 if pending and not allow_pending else 0


def main() -> int:
    if len(sys.argv) in (4, 5) and sys.argv[1] == "--worker":
        return run_module(Path(sys.argv[2]), Path(sys.argv[3]), Path(sys.argv[4]) if len(sys.argv) == 5 else None)
    repo = Path(__file__).resolve().parents[3]
    root = repo / "v1/tests/bijux-docs/generated"
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--allow-pending", action="store_true", help="run portable modules while explicitly reporting unresolved modules")
    parser.add_argument("--source", action="store_true", help="qualify source and nested artifact-validation tests")
    args = parser.parse_args()
    if args.source:
        root = repo / "v1/tests/source"
    return execute(root, root / "ownership.json", repo / ("artifacts/v1/source-tests/inventory.json" if args.source else "artifacts/v1/generated-tests/inventory.json"), args.allow_pending, root if args.source else None)


if __name__ == "__main__":
    raise SystemExit(main())
