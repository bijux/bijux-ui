#!/usr/bin/env bash
# Exercise the real frozen publication recipe with conflicting consumer settings.
set -euo pipefail
workspace="$(git rev-parse --show-toplevel)"
consumer="${workspace}/artifacts/v1/installer-native/consumer"
mkdir -p "${consumer}"
printf '[tool.uv]\nconstraint-dependencies = ["certifi>=2026.10.19"]\n' > "${consumer}/pyproject.toml"
printf 'certifi==0\n' > "${consumer}/constraints.txt"
printf 'certifi==0\n' > "${consumer}/overrides.txt"
cd "${consumer}"
UV_CONSTRAINT="${consumer}/constraints.txt" UV_OVERRIDE="${consumer}/overrides.txt" \
UV_CONFIG_FILE="${consumer}/pyproject.toml" UV_NO_CONFIG=0 PIP_CONSTRAINT="${consumer}/constraints.txt" \
  python -B "${workspace}/v1/shared/bijux-docs/tooling/security/install_publication_renderer.py" \
  --recipe history --python "$(command -v python)"
test -s artifacts/docs/publication/python-admission.json
