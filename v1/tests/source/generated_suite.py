"""Discover and execute explicitly owned generated MkDocs test modules."""
from __future__ import annotations

import argparse
import ast
from concurrent.futures import ThreadPoolExecutor, as_completed
import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


def browser_ownership(root: Path, manifest: Path, renderer_ids: set[str], command_ids: set[str]) -> int:
    """Reconcile source ownership only; browser receipts establish execution."""
    declaration = json.loads(manifest.read_text())
    if declaration.get("schema") != 1 or not isinstance(declaration.get("modules"), dict):
        raise ValueError("Invalid generated-test ownership manifest")
    modules = declaration["modules"]
    actual_paths = {p.relative_to(root).as_posix() for p in root.rglob("test_*.py") if p.is_file()}
    if not actual_paths or actual_paths != set(modules):
        raise ValueError("Generated-test module discovery differs from ownership")
    declared: list[str] = []
    for name in sorted(actual_paths):
        item = modules[name]
        if item.get("owner") != "ui" or item.get("status") != "active":
            raise ValueError("Generated-test ownership must be active and explicit")
        ids = item.get("ids")
        if not isinstance(ids, list) or not ids or len(ids) != len(set(ids)):
            raise ValueError("Generated-test IDs must be nonempty and unique")
        path = root / name
        tree = ast.parse(path.read_text())
        discovered = [f"{path.stem}.{node.name}.{method.name}" for node in tree.body
                      if isinstance(node, ast.ClassDef) for method in node.body
                      if isinstance(method, (ast.FunctionDef, ast.AsyncFunctionDef)) and method.name.startswith("test_")]
        if len(discovered) != len(set(discovered)) or set(discovered) != set(ids):
            raise ValueError(f"Generated-test IDs differ from source: {name}")
        declared.extend(ids)
    if len(declared) != len(set(declared)):
        raise ValueError("Generated-test IDs overlap across modules")
    expected = set(declared)
    if expected & renderer_ids & command_ids or expected - (renderer_ids | command_ids):
        raise ValueError("Browser control ownership is missing or overlapping")
    return len(expected)


def browser_control_ids(repo: Path) -> tuple[set[str], set[str]]:
    root = repo / "v1/tests/bijux-docs/execution"
    def load(name: str, path: Path):
        spec = importlib.util.spec_from_file_location(name, path)
        if spec is None or spec.loader is None:
            raise ValueError("Browser control source is unavailable")
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        return module
    renderer = load("generated_renderer_ownership", root / "renderer_controls.py")
    commands = load("generated_command_ownership", root / "publication_gate.py")
    return set(renderer.expected_python_ids()), set(commands.EXPECTED_IDS)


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
            top_level: Path | None = None, workers: int = 1) -> int:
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
        if not 1 <= workers <= 8:
            raise ValueError("test worker count must be between one and eight")
        active = []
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
            entry = {"path": name, "status": "running"}
            result["modules"].append(entry)
            active.append((name, expected, entry))
        retain()

        def qualify(name, expected):
            with tempfile.TemporaryDirectory(dir=report.parent) as directory:
                result_path = Path(directory) / "result.json"
                try:
                    proc = subprocess.run(
                        [sys.executable, "-B", str(Path(__file__).resolve()), "--worker", str(root / name), str(result_path),
                         *([str(top_level)] if top_level else [])],
                        capture_output=True, text=True, check=False, timeout=600,
                    )
                except subprocess.TimeoutExpired:
                    return ({"path": name, "status": "failed", "tests": 0, "ids": [],
                             "output": "Test module exceeded 600 seconds"}, [f"generated test module timed out: {name}"])
                try:
                    observed = json.loads(result_path.read_text())
                except (OSError, ValueError):
                    observed = {}
            ids = observed.get("ids", [])
            if not isinstance(ids, list):
                ids = []
            passed = (proc.returncode == 0 and observed.get("successful") is True
                      and observed.get("skipped") == 0 and observed.get("expected_failures") == 0
                      and len(ids) > 0 and len(ids) == len(set(ids)) and set(ids) == set(expected))
            errors = []
            if set(ids) != set(expected):
                errors.append(f"test ID mismatch in {name}: missing {sorted(set(expected) - set(ids))}; unexpected {sorted(set(ids) - set(expected))}")
            if not passed:
                errors.append(f"generated test module failed, skipped or collected no tests: {name}")
            return ({"path": name, "status": "passed" if passed else "failed", "tests": len(ids),
                     "ids": ids, "output": proc.stdout + proc.stderr}, errors)

        with ThreadPoolExecutor(max_workers=workers) as pool:
            futures = {pool.submit(qualify, name, expected): entry for name, expected, entry in active}
            for future in as_completed(futures):
                entry, errors = future.result()
                futures[future].update(entry)
                result["errors"].extend(errors)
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
    parser.add_argument("--workers", type=int, default=1, help="independent test modules to execute concurrently")
    parser.add_argument("--check-browser-ownership", action="store_true", help="reconcile ownership without claiming execution")
    args = parser.parse_args()
    if args.check_browser_ownership:
        if args.source or args.allow_pending:
            parser.error("Browser ownership applies only to complete generated tests")
        renderer, commands = browser_control_ids(repo)
        count = browser_ownership(root, root / "ownership.json", renderer, commands)
        print(f"Browser control ownership covers {count} generated IDs; execution requires browser receipts")
        return 0
    if args.source:
        root = repo / "v1/tests/source"
    return execute(root, root / "ownership.json", repo / ("artifacts/v1/source-tests/inventory.json" if args.source else "artifacts/v1/generated-tests/inventory.json"), args.allow_pending, root if args.source else None, args.workers)


if __name__ == "__main__":
    raise SystemExit(main())
