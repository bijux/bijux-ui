"""Check the tools and locks needed by individual contributor operations."""
from __future__ import annotations

from pathlib import Path
import re
import shutil
import subprocess
import sys

PYTHON = (3, 13, 18)
NODE = "24.21.0"
UV = "0.11.17"


class PrerequisiteError(RuntimeError):
    """A contributor operation cannot run with the available tools."""


def artifact_path(root: Path, path: Path) -> Path:
    """Keep contributor outputs inside ordinary repository artifact paths."""
    root = root.resolve()
    if not path.is_relative_to(root / "artifacts"):
        raise PrerequisiteError(f"Contributor output must stay under repository artifacts: {path}")
    current = path
    while current != root:
        if current.is_symlink():
            raise PrerequisiteError(f"Contributor output must not traverse a symbolic link: {current}")
        current = current.parent
    return path


def executable(name: str, remedy: str) -> str:
    path = shutil.which(name)
    if path is None:
        raise PrerequisiteError(f"{name} is required; {remedy}")
    return path


def version(path: str, expected: str, remedy: str) -> None:
    result = subprocess.run([path, "--version"], text=True, capture_output=True, check=False)
    output = result.stdout.strip() or result.stderr.strip()
    if result.returncode or not re.search(rf"(?<![\d.]){re.escape(expected)}(?![\d.])", output):
        raise PrerequisiteError(f"{Path(path).name} {expected} is required; found {output or 'no version'}. {remedy}")


def check(operation: str, root: Path) -> dict[str, str]:
    """Return validated executable paths; do not install or change files."""
    if operation not in {"setup", "quick", "browser", "full"}:
        raise ValueError(f"unknown contributor operation: {operation}")
    if sys.version_info[:3] != PYTHON:
        raise PrerequisiteError("Python 3.13.18 is required; select it before running the contributor command")
    required = {
        "node": "install Node 24.21.0",
        "npm": "install npm with Node 24.21.0",
        "git": "install Git and make it available on PATH",
    }
    if operation == "setup":
        required["uv"] = "install uv 0.11.17"
    if operation == "full":
        required["ruby"] = "install Ruby with the Psych YAML library"
        required["make"] = "install GNU Make for the renderer command tests"
    tools = {name: executable(name, remedy) for name, remedy in required.items()}
    version(tools["node"], NODE, "Select the admitted Node release.")
    if "uv" in tools:
        version(tools["uv"], UV, "Select the admitted uv release.")
    if "ruby" in tools:
        result = subprocess.run([tools["ruby"], "-e", "require 'psych'"], capture_output=True, text=True, check=False)
        if result.returncode:
            raise PrerequisiteError("Ruby Psych is required; install or repair the Psych YAML library")
    for relative in ("v1/tests/bijux-docs/package-lock.json", "v1/tests/bijux-docs/generated/requirements.lock.txt"):
        path = root / relative
        if not path.is_file() or not path.stat().st_size:
            raise PrerequisiteError(f"Required lock is missing or empty: {relative}; restore it from the repository")
    return tools
