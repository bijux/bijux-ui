"""Install isolated contributor dependencies under repository artifacts."""
from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

from . import environment


def lock_identity(root: Path) -> dict[str, str]:
    paths = ("v1/tests/bijux-docs/package.json", "v1/tests/bijux-docs/package-lock.json",
             "v1/tests/bijux-docs/generated/requirements.lock.txt")
    return {path: hashlib.sha256((root / path).read_bytes()).hexdigest() for path in paths}


def setup(root: Path) -> dict:
    """Install from the exact locks without writing into the authored tree."""
    root = root.resolve()
    tools = environment.check("setup", root)
    locks = lock_identity(root)
    artifacts = environment.artifact_path(root, root / "artifacts/v1/development")
    artifacts.mkdir(parents=True, exist_ok=True)
    state_path = artifacts / "runtime.json"
    environment.artifact_path(root, state_path)
    if state_path.exists():
        try:
            state = json.loads(state_path.read_text())
            if not isinstance(state, dict) or state.get("schema") != 1 or not isinstance(state.get("runtime"), str):
                raise ValueError("invalid runtime state")
        except (OSError, ValueError) as error:
            raise environment.PrerequisiteError(f"Contributor runtime state is invalid; preserve and inspect {state_path}") from error
        runtime = Path(state.get("runtime", "")).resolve()
        if (state.get("schema") == 1 and state.get("locks") == locks
                and runtime.is_relative_to(artifacts / "runtimes")
                and (runtime / "python/bin/python").is_file()
                and (runtime / "node/node_modules/@playwright/test/package.json").is_file()):
            return state

    runtimes = environment.artifact_path(root, artifacts / "runtimes")
    environment.artifact_path(root, artifacts / "cache/uv")
    environment.artifact_path(root, artifacts / "cache/npm")
    runtimes.mkdir(parents=True, exist_ok=True)
    runtime = Path(tempfile.mkdtemp(prefix="locked-", dir=runtimes))
    python = runtime / "python/bin/python"
    node = runtime / "node"
    try:
        subprocess.run([sys.executable, "-m", "venv", "--without-pip", str(runtime / "python")], check=True)
        subprocess.run([tools["uv"], "pip", "sync", "--python", str(python), "--only-binary", ":all:",
                        str(root / "v1/tests/bijux-docs/generated/requirements.lock.txt")], check=True,
                       env={**os.environ, "UV_CACHE_DIR": str(artifacts / "cache/uv")})
        node.mkdir()
        for name in ("package.json", "package-lock.json"):
            shutil.copy2(root / "v1/tests/bijux-docs" / name, node / name)
        subprocess.run([tools["npm"], "ci", "--prefix", str(node)], check=True,
                       env={**os.environ, "NPM_CONFIG_CACHE": str(artifacts / "cache/npm")})
        if lock_identity(root) != locks:
            raise environment.PrerequisiteError("A dependency lock changed during setup; retry with stable source files")
        state = {"schema": 1, "runtime": str(runtime), "locks": locks}
        temporary = runtime / "runtime.json"
        temporary.write_text(json.dumps(state, indent=2) + "\n")
        os.replace(temporary, state_path)
        return state
    except BaseException:
        # This unpublished runtime was created by this invocation and has no consumers.
        shutil.rmtree(runtime)
        raise
