"""Run contributor checks using repository-owned artifact environments."""
from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

from . import environment, runtime


def source_identity(root: Path) -> str:
    """Identify copied source bytes without traversing ignored runtime trees."""
    entries = []
    excluded = {"node_modules", "artifacts", "__pycache__"}
    for directory, names, files in os.walk(root, followlinks=False):
        names[:] = [name for name in names if name not in excluded]
        for name in names + files:
            if name in excluded or name.endswith(".pyc"):
                continue
            path = Path(directory) / name
            relative = path.relative_to(root).as_posix()
            if path.is_symlink():
                entries.append((relative, "link", os.readlink(path)))
            elif path.is_file():
                entries.append((relative, "file", hashlib.sha256(path.read_bytes()).hexdigest()))
    return hashlib.sha256(json.dumps(sorted(entries), separators=(",", ":"), ensure_ascii=True).encode()).hexdigest()


def current(root: Path, operation: str) -> tuple[dict, dict[str, str], dict[str, str]]:
    root = root.resolve()
    tools = environment.check(operation, root)
    artifacts = root / "artifacts/v1/development"
    try:
        state = json.loads((artifacts / "runtime.json").read_text())
        selected = Path(state["runtime"]).resolve()
        if (state["schema"] != 1 or state["locks"] != runtime.lock_identity(root)
                or not selected.is_relative_to(artifacts / "runtimes")
                or not (selected / "python/bin/python").is_file()
                or not (selected / "node/node_modules/@playwright/test/cli.js").is_file()):
            raise ValueError("runtime does not match the selected locks")
    except (OSError, ValueError, KeyError, TypeError) as error:
        raise environment.PrerequisiteError("Run the contributor setup command for the current dependency locks") from error
    scratch = artifacts / "scratch"
    scratch.mkdir(parents=True, exist_ok=True)
    env = {**os.environ, "PYTHONDONTWRITEBYTECODE": "1", "TMPDIR": str(scratch),
           "NODE_PATH": str(selected / "node/node_modules"),
           "PLAYWRIGHT_BROWSERS_PATH": str(selected / "browsers"),
           "PATH": str(selected / "python/bin") + os.pathsep + os.environ.get("PATH", "")}
    return state, tools, env


def quick(root: Path) -> None:
    root = root.resolve()
    state, tools, env = current(root, "quick")
    python = Path(state["runtime"]) / "python/bin/python"
    tests = sorted((root / "v1/tests/bijux-docs/unit").glob("*.test.js"))
    tests += sorted((root / "v1/tests/bijux-docs/unit").glob("*.test.cjs"))
    if not tests:
        raise environment.PrerequisiteError("Reader unit tests are missing; restore the checkout")
    subprocess.run([tools["node"], "--test", *(str(path) for path in tests)], cwd=root, env=env, check=True)
    subprocess.run([str(python), "-B", "-m", "unittest", "v1.tests.source.test_generated_suite",
                    "v1.tests.source.test_development_environment", "v1.tests.source.test_development_runtime"],
                   cwd=root, env=env, check=True)


def install_browsers(root: Path) -> None:
    root = root.resolve()
    state, tools, env = current(root, "browser")
    playwright = Path(state["runtime"]) / "node/node_modules/@playwright/test/cli.js"
    subprocess.run([tools["node"], str(playwright), "install", "chromium", "firefox", "webkit"],
                   cwd=root, env=env, check=True)


def browser(root: Path) -> None:
    root = root.resolve()
    state, tools, env = current(root, "browser")
    browsers = Path(env["PLAYWRIGHT_BROWSERS_PATH"])
    if not browsers.is_dir() or not any(browsers.iterdir()):
        raise environment.PrerequisiteError("Browser binaries are missing; run the contributor install-browsers command")
    artifacts = root / "artifacts/v1/development"
    runs = artifacts / "runs"
    runs.mkdir(parents=True, exist_ok=True)
    run = Path(tempfile.mkdtemp(prefix="reader-", dir=runs))
    generated = run / "generated"
    source = run / "source/v1"
    identity = source_identity(root / "v1")
    shutil.copytree(root / "v1", source, symlinks=True,
                    ignore=shutil.ignore_patterns("node_modules", "artifacts", "__pycache__", "*.pyc"))
    if source_identity(root / "v1") != identity or source_identity(source) != identity:
        raise environment.PrerequisiteError("MkDocs source changed while preparing the reader fixture; retry with stable files")
    (run / "source.json").write_text(json.dumps({"schema": 1, "v1_sha256": identity}, indent=2) + "\n")
    (source / "tests/bijux-docs/node_modules").symlink_to(Path(state["runtime"]) / "node/node_modules", target_is_directory=True)
    env.update(BIJUX_GENERATED_ROOT=str(generated), BIJUX_UI_ARTIFACT_ROOT=str(run / "browser"))
    print("Reader evidence:", run, flush=True)
    python = Path(state["runtime"]) / "python/bin/python"
    subprocess.run([str(python), "-B", str(source / "tests/bijux-docs/generated/build.py"),
                    "--output", str(generated)], cwd=root, env=env, check=True)
    playwright = Path(state["runtime"]) / "node/node_modules/@playwright/test/cli.js"
    subprocess.run([tools["node"], str(playwright), "test", "--config",
                    str(source / "tests/bijux-docs/playwright.development.config.cjs")],
                   cwd=root, env=env, check=True)
