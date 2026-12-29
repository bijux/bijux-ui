#!/usr/bin/env bash
# Project the accepted UI v1 documentation implementation into a consumer.
set -euo pipefail
export PYTHONDONTWRITEBYTECODE=1
mode="${1:-}"
if [[ -n "$mode" && "$mode" != "--check" ]] || [[ "$#" -gt 1 ]]; then
  echo "Usage: sync_docs.sh [--check]" >&2; exit 1
fi
repo_root="$(git rev-parse --show-toplevel)"
ui_root="${BIJUX_UI_ROOT:?BIJUX_UI_ROOT must identify the UI checkout}"
ui_ref="${BIJUX_UI_REF:?BIJUX_UI_REF must identify the accepted UI commit}"
[[ "$ui_ref" =~ ^[0-9a-f]{40}$ ]] || { echo 'ERROR: UI reference must be a full commit SHA' >&2; exit 1; }
ui_origin="$(git -C "$ui_root" remote get-url origin)"
case "$ui_origin" in
  https://github.com/bijux/bijux-ui.git|git@github.com:bijux/bijux-ui.git) ;;
  *) echo 'ERROR: UI checkout must originate from bijux/bijux-ui' >&2; exit 1 ;;
esac
[[ "$(git -C "$ui_root" rev-parse HEAD)" == "$ui_ref" ]] || { echo 'ERROR: UI checkout differs from its selected commit' >&2; exit 1; }
# Verify the verifier before using it to compare all renderer files with GitHub.
for path in v1/tooling/sync_docs.sh v1/tooling/verify_source.py; do
  git -C "$ui_root" show "$ui_ref:$path" | cmp -s - "$ui_root/$path" || { echo "ERROR: modified UI entrypoint: $path" >&2; exit 1; }
done
shared_root="$ui_root/v1/shared/bijux-docs"
python3 "$ui_root/v1/tooling/verify_source.py" --source "$shared_root" --commit "$ui_ref"
export BIJUX_DOCS_SOURCE_MODE=accepted-github BIJUX_DOCS_SOURCE_SHA="$ui_ref" BIJUX_DOCS_SOURCE_ORIGIN="$ui_origin"
if [[ "$mode" == "--check" ]]; then
  python3 "$shared_root/tooling/scripts/sync_mkdocs_hub.py" "$repo_root" "$shared_root" --check
  python3 "$shared_root/tooling/scripts/project_bijux_docs.py" "$repo_root" "$shared_root" --check
else
  python3 "$shared_root/tooling/scripts/project_bijux_docs.py" "$repo_root" "$shared_root" --preflight --include-config
  python3 "$shared_root/tooling/scripts/sync_mkdocs_hub.py" "$repo_root" "$shared_root"
  python3 "$shared_root/tooling/scripts/project_bijux_docs.py" "$repo_root" "$shared_root"
fi
python3 "$ui_root/v1/tooling/verify_source.py" --source "$shared_root" --commit "$ui_ref"
echo 'Bijux docs synchronized from the accepted UI v1 source'
