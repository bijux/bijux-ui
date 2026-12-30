"""Locate catalogue test evidence within its repository's artifacts directory."""
from pathlib import Path


def artifacts(source: Path) -> Path:
    # The distributed tree may be checked out as UI's v1 directory or at a consumer root.
    if source.name == "v1" and (source.parent / "tooling/verification-plan.ts").is_file():
        return source.parent / "artifacts"
    return source / "artifacts"
