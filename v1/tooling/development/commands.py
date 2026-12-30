"""Run contributor checks using repository-owned artifact environments."""
from __future__ import annotations

import hashlib
import fcntl
import json
import os
from pathlib import Path
import shutil
import stat
import subprocess
import tempfile
from contextlib import contextmanager

from . import environment, runtime


@contextmanager
def operation_lock(root: Path):
    """Prevent cleanup and setup from racing active contributor commands."""
    artifacts = root.resolve() / "artifacts/v1/development"
    for path in (artifacts, *artifacts.parents):
        if path.is_symlink():
            raise environment.PrerequisiteError(f"Contributor artifacts must not traverse a symbolic link: {path}")
    artifacts.mkdir(parents=True, exist_ok=True)
    lock = artifacts / ".operation.lock"
    if lock.is_symlink():
        raise environment.PrerequisiteError("Contributor operation lock must be an ordinary file")
    descriptor = os.open(lock, os.O_WRONLY | os.O_CREAT | os.O_NOFOLLOW, 0o600)
    with os.fdopen(descriptor, "a") as stream:
        try:
            fcntl.flock(stream, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as error:
            raise environment.PrerequisiteError("Another contributor command is active; retry after it finishes") from error
        try:
            yield
        finally:
            fcntl.flock(stream, fcntl.LOCK_UN)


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


def tree_identity(root: Path) -> str:
    """Identify every output entry without following symbolic links."""
    entries = []
    for directory, names, files in os.walk(root, followlinks=False):
        for name in names + files:
            path = Path(directory) / name
            relative = path.relative_to(root).as_posix()
            if path.is_symlink():
                entries.append((relative, "link", os.readlink(path)))
            elif path.is_dir():
                entries.append((relative, "directory", ""))
            elif path.is_file():
                entries.append((relative, "file", hashlib.sha256(path.read_bytes()).hexdigest()))
            else:
                raise environment.PrerequisiteError(f"Unsupported cleanup entry: {path}")
    return hashlib.sha256(json.dumps(sorted(entries), separators=(",", ":"), ensure_ascii=True).encode()).hexdigest()


def current(root: Path, operation: str) -> tuple[dict, dict[str, str], dict[str, str]]:
    root = root.resolve()
    tools = environment.check(operation, root)
    artifacts = root / "artifacts/v1/development"
    try:
        state_path = environment.artifact_path(root, artifacts / "runtime.json")
        state = json.loads(state_path.read_text())
        selected = Path(state["runtime"]).resolve()
        if (state["schema"] != 1 or state["locks"] != runtime.lock_identity(root)
                or not selected.is_relative_to(artifacts / "runtimes")
                or not (selected / "python/bin/python").is_file()
                or not (selected / "node/node_modules/@playwright/test/cli.js").is_file()):
            raise ValueError("runtime does not match the selected locks")
    except (OSError, ValueError, KeyError, TypeError) as error:
        raise environment.PrerequisiteError("Run the contributor setup command for the current dependency locks") from error
    scratch = environment.artifact_path(root, artifacts / "scratch")
    browsers = environment.artifact_path(root, artifacts / "browsers")
    scratch.mkdir(parents=True, exist_ok=True)
    env = {**os.environ, "PYTHONDONTWRITEBYTECODE": "1", "TMPDIR": str(scratch),
           "NODE_PATH": str(selected / "node/node_modules"),
           "PLAYWRIGHT_BROWSERS_PATH": str(browsers),
           "PATH": str(selected / "python/bin") + os.pathsep + os.environ.get("PATH", "")}
    return state, tools, env


def capture_source(root: Path, state: dict, purpose: str) -> tuple[Path, Path]:
    runs = environment.artifact_path(root, root / "artifacts/v1/development/runs")
    runs.mkdir(parents=True, exist_ok=True)
    run = Path(tempfile.mkdtemp(prefix=purpose + "-", dir=runs))
    source = run / "source/v1"
    identity = source_identity(root / "v1")
    shutil.copytree(root / "v1", source, symlinks=True,
                    ignore=shutil.ignore_patterns("node_modules", "artifacts", "__pycache__", "*.pyc"))
    if source_identity(root / "v1") != identity or source_identity(source) != identity:
        raise environment.PrerequisiteError("MkDocs source changed while preparing the reader fixture; retry with stable files")
    for directory, _, files in os.walk(source, followlinks=False):
        path = Path(directory)
        path.chmod(path.stat().st_mode | stat.S_IWUSR | stat.S_IXUSR)
        for name in files:
            path = Path(directory) / name
            if not path.is_symlink():
                path.chmod(path.stat().st_mode | stat.S_IWUSR)
    (run / "source.json").write_text(json.dumps({"schema": 1, "v1_sha256": identity}, indent=2) + "\n")
    (source / "tests/bijux-docs/node_modules").symlink_to(Path(state["runtime"]) / "node/node_modules", target_is_directory=True)
    return run, source


def require_stable_source(root: Path, expected: str) -> None:
    if source_identity(root / "v1") != expected:
        raise environment.PrerequisiteError("MkDocs source changed during verification; rerun against stable files")


def quick(root: Path) -> None:
    root = root.resolve()
    state, tools, env = current(root, "quick")
    python = Path(state["runtime"]) / "python/bin/python"
    run, source = capture_source(root, state, "quick")
    identity = json.loads((run / "source.json").read_text())["v1_sha256"]
    print("Quick-check evidence:", run, flush=True)
    tests = sorted((source / "tests/bijux-docs/unit").glob("*.test.js"))
    tests += sorted((source / "tests/bijux-docs/unit").glob("*.test.cjs"))
    if not tests:
        raise environment.PrerequisiteError("Reader unit tests are missing; restore the checkout")
    subprocess.run([tools["node"], "--test", *(str(path) for path in tests)], cwd=root, env=env, check=True)
    subprocess.run([str(python), "-B", "-m", "unittest", "v1.tests.source.test_generated_suite",
                    "v1.tests.source.test_development_environment", "v1.tests.source.test_development_runtime",
                    "v1.tests.source.test_development_commands"],
                   cwd=root, env=env, check=True)
    require_stable_source(root, identity)


def install_browsers(root: Path, engines: tuple[str, ...] = ("chromium", "firefox", "webkit"),
                     *, with_dependencies: bool = False) -> None:
    root = root.resolve()
    state, tools, env = current(root, "browser")
    playwright = Path(state["runtime"]) / "node/node_modules/@playwright/test/cli.js"
    subprocess.run([tools["node"], str(playwright), "install", *(["--with-deps"] if with_dependencies else []), *engines],
                   cwd=root, env=env, check=True)


def check_browsers(state: dict, tools: dict[str, str], env: dict[str, str], *, full: bool) -> None:
    browsers = Path(env["PLAYWRIGHT_BROWSERS_PATH"])
    engines = ("chromium", "firefox", "webkit") if full else ("chromium",)
    required = tuple(engine + "-" for engine in engines)
    if not browsers.is_dir() or any(not any(path.name.startswith(prefix) for path in browsers.iterdir()) for prefix in required):
        raise environment.PrerequisiteError("Browser binaries are missing; run the contributor install-browsers command")
    module = Path(state["runtime"]) / "node/node_modules/playwright"
    program = ("const p=require(process.argv[1]);"
               "(async()=>{for(const name of process.argv.slice(2)){const b=await p[name].launch({headless:true,timeout:20000});await b.close();}})()"
               ".catch(e=>{console.error(e.message);process.exitCode=1;});")
    try:
        result = subprocess.run([tools["node"], "-e", program, str(module), *engines], env=env,
                                capture_output=True, text=True, timeout=75, check=False)
    except subprocess.TimeoutExpired as error:
        raise environment.PrerequisiteError("Browser preflight timed out; check the installed engines and system libraries") from error
    if result.returncode:
        raise environment.PrerequisiteError("Browser preflight failed; run install-browsers with --with-deps on Linux and check system libraries: "
                                            + (result.stderr.strip() or "browser did not launch"))


def reader(root: Path, state: dict, tools: dict[str, str], env: dict[str, str], *, full: bool,
           preflight: bool = True) -> None:
    if preflight:
        check_browsers(state, tools, env, full=full)
    run, source = capture_source(root, state, "qualification" if full else "reader")
    identity = json.loads((run / "source.json").read_text())["v1_sha256"]
    generated = run / "generated"
    env.update(BIJUX_GENERATED_ROOT=str(generated), BIJUX_UI_ARTIFACT_ROOT=str(run / "browser"))
    for key in ("BIJUX_UI_BROWSER_ENGINE", "BIJUX_UI_PROJECTS", "BIJUX_UI_PROFILE"):
        env.pop(key, None)
    if full:
        env["BIJUX_UI_FULL_GATE"] = "1"
    else:
        env.pop("BIJUX_UI_FULL_GATE", None)
    print("Reader evidence:", run, flush=True)
    python = Path(state["runtime"]) / "python/bin/python"
    subprocess.run([str(python), "-B", str(source / "tests/bijux-docs/generated/build.py"),
                    "--output", str(generated)], cwd=root, env=env, check=True)
    playwright = Path(state["runtime"]) / "node/node_modules/@playwright/test/cli.js"
    subprocess.run([tools["node"], str(playwright), "test", "--config",
                    str(source / ("tests/bijux-docs/playwright.config.js" if full else "tests/bijux-docs/playwright.development.config.cjs"))],
                   cwd=root, env=env, check=True)
    require_stable_source(root, identity)
    (run / "cleanup.json").write_text(json.dumps({"schema": 1, "generated_sha256": tree_identity(generated)}, indent=2) + "\n")


def browser(root: Path) -> None:
    root = root.resolve()
    state, tools, env = current(root, "browser")
    reader(root, state, tools, env, full=False)


def full(root: Path) -> None:
    """Run the complete current Python and generated-shell developer gates."""
    root = root.resolve()
    state, tools, env = current(root, "full")
    python = str(Path(state["runtime"]) / "python/bin/python")
    check_browsers(state, tools, env, full=True)
    identity = source_identity(root / "v1")
    quick(root)
    require_stable_source(root, identity)
    for args in ([], ["--source"]):
        subprocess.run([python, "-B", str(root / "v1/tests/source/generated_suite.py"), *args],
                       cwd=root, env=env, check=True)
        require_stable_source(root, identity)
    reader(root, state, tools, env, full=True, preflight=False)
    require_stable_source(root, identity)


def clean(root: Path) -> tuple[int, int]:
    """Remove unchanged regenerable reader sites while retaining evidence."""
    root = root.resolve()
    runs = environment.artifact_path(root, root / "artifacts/v1/development/runs")
    if not runs.is_dir():
        return 0, 0
    source = source_identity(root / "v1")
    removed = preserved = 0
    for run in sorted(runs.iterdir()):
        if not run.is_dir() or run.is_symlink() or not run.name.startswith(("reader-", "qualification-")):
            continue
        generated = run / "generated"
        if not generated.is_dir() or generated.is_symlink():
            continue
        try:
            capture = json.loads((run / "source.json").read_text())
            record = json.loads((run / "cleanup.json").read_text())
            eligible = (capture.get("schema") == 1 and capture.get("v1_sha256") == source
                        and record.get("schema") == 1 and record.get("generated_sha256") == tree_identity(generated))
        except (OSError, ValueError, TypeError, environment.PrerequisiteError):
            eligible = False
        if not eligible:
            preserved += 1
            continue
        shutil.rmtree(generated)
        removed += 1
    return removed, preserved
