"""Discover and execute explicitly owned generated MkDocs test modules."""
from __future__ import annotations

import argparse
import json
from pathlib import Path
import re
import subprocess
import sys


def execute(root: Path, manifest: Path, report: Path, allow_pending: bool = False) -> int:
    result = {"schema": 1, "modules": [], "errors": []}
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
            path = root / name
            proc = subprocess.run(
                [sys.executable, "-B", "-m", "unittest", "discover", "-v", "-s", str(path.parent), "-p", path.name],
                capture_output=True, text=True, check=False,
            )
            output = proc.stdout + proc.stderr
            count = re.search(r"^Ran (\d+) tests? in ", proc.stderr, re.MULTILINE)
            skips = re.search(r"\bskipped=([0-9]+)", proc.stderr)
            ids = re.findall(r"^\S+ \(([^)]+)\) \.\.\. ok$", proc.stderr, re.MULTILINE)
            passed = (proc.returncode == 0 and count is not None and int(count.group(1)) > 0
                      and not skips and len(ids) == len(set(ids)) == int(count.group(1)))
            result["modules"].append({"path": name, "status": "passed" if passed else "failed", "tests": int(count.group(1)) if count else 0, "ids": ids, "output": output})
            if not passed:
                result["errors"].append(f"generated test module failed, skipped or collected no tests: {name}")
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
    repo = Path(__file__).resolve().parents[3]
    root = repo / "v1/tests/bijux-docs/generated"
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--allow-pending", action="store_true", help="run portable modules while explicitly reporting unresolved modules")
    args = parser.parse_args()
    return execute(root, root / "ownership.json", repo / "artifacts/v1/generated-tests/inventory.json", args.allow_pending)


if __name__ == "__main__":
    raise SystemExit(main())
