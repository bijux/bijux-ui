"""Contributor entrypoint for MkDocs tools and reader checks."""
from __future__ import annotations

import argparse
from pathlib import Path
import subprocess
import sys

from . import commands, environment, runtime


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("operation", choices=("setup", "install-browsers", "quick", "browser"))
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[3]
    try:
        if args.operation == "setup":
            state = runtime.setup(root)
            print("Contributor runtime:", state["runtime"])
        else:
            {"install-browsers": commands.install_browsers, "quick": commands.quick,
             "browser": commands.browser}[args.operation](root)
    except (environment.PrerequisiteError, OSError, subprocess.CalledProcessError) as error:
        print("Contributor check failed:", error, file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
