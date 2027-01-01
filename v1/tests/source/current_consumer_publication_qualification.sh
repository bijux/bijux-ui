#!/usr/bin/env bash
# Qualify an accepted consumer documentation source without publishing it.
set -euo pipefail
consumer="${1:-}"
consumer_ref="${2:-}"
case "$consumer" in core|gnss) ;; *) echo "Unsupported consumer" >&2; exit 1 ;; esac
[[ "$consumer_ref" =~ ^[0-9a-f]{40}$ ]] || { echo 'Consumer source requires a full lowercase commit SHA' >&2; exit 1; }
workspace="$(git rev-parse --show-toplevel)"
consumer_root="$workspace/artifacts/${consumer}-current-publication/source"
[[ ! -e "$consumer_root" ]] || { echo 'Preserve the existing qualification checkout' >&2; exit 1; }
mkdir -p "$consumer_root"
git -C "$consumer_root" init --quiet
git -C "$consumer_root" remote add origin "https://github.com/bijux/bijux-${consumer}.git"
git -C "$consumer_root" fetch --quiet origin +refs/heads/main:refs/remotes/origin/main
[[ "$(git -C "$consumer_root" rev-parse refs/remotes/origin/main)" == "$consumer_ref" ]] || { echo 'Consumer source is not current accepted main' >&2; exit 1; }
git -C "$consumer_root" checkout --quiet --detach "$consumer_ref"
cd "$consumer_root"
ui_ref="$(cat .github/standards/bijux-ui.sha)"
[[ "$ui_ref" =~ ^[0-9a-f]{40}$ ]] || { echo 'UI source pin is not immutable' >&2; exit 1; }
[[ "$(grep -cF "bijux/bijux-ui/.github/workflows/deploy-documentation.yml@$ui_ref" .github/workflows/deploy-docs.yml)" == 1 ]] || { echo 'Caller and renderer UI pins differ' >&2; exit 1; }
ui_root="$consumer_root/artifacts/accepted-ui/$ui_ref"
mkdir -p "$ui_root"
git -C "$ui_root" init --quiet
git -C "$ui_root" remote add origin https://github.com/bijux/bijux-ui.git
git -C "$ui_root" fetch --quiet origin +refs/heads/main:refs/remotes/origin/main
git -C "$ui_root" merge-base --is-ancestor "$ui_ref" refs/remotes/origin/main || { echo 'UI source is not in accepted main history' >&2; exit 1; }
git -C "$ui_root" checkout --quiet --detach "$ui_ref"
export BIJUX_UI_ROOT="$ui_root" BIJUX_UI_REF="$ui_ref" GITHUB_SHA="$consumer_ref"
export PYTHONDONTWRITEBYTECODE=1
printf 'Qualifying %s %s with accepted UI %s; no deployment\n' "$consumer" "$consumer_ref" "$ui_ref"
bash "$ui_root/v1/tooling/sync_docs.sh" --check
make --no-print-directory gh-docs-install
make --no-print-directory gh-docs-build
make --no-print-directory gh-docs-verify
CONSUMER="$consumer" python3 -B - <<'PY'
import os
import json
from pathlib import Path
site = Path('artifacts/docs/site')
routes = {
    'gnss': ('bijux-gnss-nav/', 'bijux-gnss-core/', 'bijux-gnss-nav/quality/invariants/', 'bijux-gnss-core/interfaces/artifact-contracts/'),
    'core': ('bijux-cli/', 'bijux-dag/', 'bijux-cli/interfaces/cli-surface/', 'bijux-dag/architecture/execution-model/'),
}[os.environ['CONSUMER']]
for name in ('index.html', 'search/search_index.json', 'sitemap.xml', *(route + 'index.html' for route in routes)):
    if not (site / name).is_file():
        raise ValueError('Required consumer output is missing: ' + name)
index = json.loads((site / 'search/search_index.json').read_text())
locations = {item.get('location', '').split('#', 1)[0] for item in index.get('docs', [])}
if not set(routes) <= locations:
    raise ValueError('Consumer section routes are missing from search')
print('Consumer root, section routes, sitemap and search are present')
PY
[[ -z "$(git status --porcelain --untracked-files=no)" ]] || { echo 'Qualification modified tracked consumer source' >&2; exit 1; }
