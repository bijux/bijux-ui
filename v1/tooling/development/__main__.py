"""Contributor entrypoint for MkDocs tools and reader checks."""
from __future__ import annotations

import argparse
from pathlib import Path
import subprocess
import sys

from . import commands, environment, runtime


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("operation", choices=("setup", "install-browsers", "quick", "browser", "full", "clean"))
    parser.add_argument("--engine", choices=("chromium", "firefox", "webkit"), help="install one engine instead of all three")
    parser.add_argument("--with-deps", action="store_true", help="install browser system dependencies where supported")
    args = parser.parse_args()
    if args.operation != "install-browsers" and (args.engine or args.with_deps):
        parser.error("--engine and --with-deps apply only to install-browsers")
    root = Path(__file__).resolve().parents[3]
    try:
        with commands.operation_lock(root):
            if args.operation == "setup":
                state = runtime.setup(root)
                print("Contributor runtime:", state["runtime"])
            elif args.operation == "clean":
                removed, preserved = commands.clean(root)
                print(f"Removed {removed} regenerable reader sites; retained {preserved} changed or unverified sites.")
            elif args.operation == "install-browsers":
                engines = (args.engine,) if args.engine else ("chromium", "firefox", "webkit")
                commands.install_browsers(root, engines, with_dependencies=args.with_deps)
            else:
                {"quick": commands.quick, "browser": commands.browser, "full": commands.full}[args.operation](root)
    except (environment.PrerequisiteError, OSError, subprocess.CalledProcessError) as error:
        print("Contributor check failed:", error, file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
