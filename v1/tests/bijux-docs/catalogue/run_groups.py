"""Run every catalogue qualification group concurrently and retain diagnostics."""
from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor
import os
from pathlib import Path
import signal
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parents[3]
EXECUTION = Path(__file__).resolve().with_name("execution.py")
GROUPS = ("source", "renderer", "typed-entrypoint", "tracked-entrypoint")
TIMEOUT_SECONDS = 600


def run_group(python: Path, output: Path, group: str, timeout: float = TIMEOUT_SECONDS) -> bool:
    environment = {**os.environ, "PYTHONDONTWRITEBYTECODE": "1", "BIJUX_COST_OWNER": "catalogue-" + group}
    log_path = output / "logs" / (group + ".log")
    if log_path.is_symlink() or (log_path.exists() and not log_path.is_file()):
        raise ValueError("Catalogue group log must be an ordinary file")
    if timeout <= 0:
        raise ValueError("Catalogue group timeout must be positive")
    deadline = time.monotonic() + timeout
    with log_path.open("x") as log:
        for operation in ("run", "verify"):
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                log.write(f"Catalogue {group} exceeded {timeout} seconds\n")
                return False
            command = [str(python), "-B", str(EXECUTION), operation, "--group", group,
                       "--output", str(output / "reports" / group)]
            if operation == "run":
                command.extend(["--python", str(python)])
            process = subprocess.Popen(command, cwd=ROOT, env=environment, stdout=log,
                                       stderr=subprocess.STDOUT, start_new_session=True)
            try:
                status = process.wait(timeout=remaining)
            except subprocess.TimeoutExpired:
                try:
                    os.killpg(process.pid, signal.SIGTERM)
                except ProcessLookupError:
                    pass
                try:
                    process.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    pass
                try:
                    os.killpg(process.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
                process.wait()
                log.write(f"Catalogue {group} {operation} exceeded {timeout} seconds\n")
                return False
            if status != 0:
                log.write(f"Catalogue {group} {operation} exited {status}\n")
                return False
    return True


def run_all(python: Path, output: Path) -> bool:
    for directory in (output, output / "logs", output / "reports"):
        if directory.is_symlink() or (directory.exists() and not directory.is_dir()):
            raise ValueError("Catalogue output must use ordinary directories")
        directory.mkdir(parents=True, exist_ok=True)
    for group in GROUPS:
        for path in (output / "logs" / (group + ".log"), output / "reports" / group):
            if path.exists() or path.is_symlink():
                raise ValueError("Preserve existing catalogue group evidence")
    with ThreadPoolExecutor(max_workers=len(GROUPS)) as executor:
        futures = {group: executor.submit(run_group, python, output, group) for group in GROUPS}
        outcomes = {group: future.result() for group, future in futures.items()}
    for group, passed in outcomes.items():
        print(f"Catalogue {group}: {'passed' if passed else 'failed'}; log: {output / 'logs' / (group + '.log')}")
    return all(outcomes.values())


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--python", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()
    output = args.output.absolute()
    artifacts = ROOT.parent / "artifacts"
    if not output.resolve().is_relative_to(artifacts.resolve()) or any(path.is_symlink() for path in (output, *output.parents)):
        parser.error("Catalogue output must be under ordinary repository artifacts")
    if not args.python.is_absolute() or not args.python.is_file():
        parser.error("Select an explicit catalogue interpreter")
    return 0 if run_all(args.python, output) else 1


if __name__ == "__main__":
    sys.exit(main())
