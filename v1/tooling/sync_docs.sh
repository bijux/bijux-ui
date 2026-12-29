#!/usr/bin/env bash
# Project the accepted UI v1 documentation implementation into a consumer.
set -euo pipefail
export PYTHONDONTWRITEBYTECODE=1
case "${BIJUX_UI_OFFLINE:-0}" in
  0) ;;
  1) export GIT_NO_LAZY_FETCH=1 GIT_ALLOW_PROTOCOL='' GIT_TERMINAL_PROMPT=0 ;;
  *) echo 'ERROR: BIJUX_UI_OFFLINE must be 0 or 1' >&2; exit 1 ;;
esac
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
verify_args=()
case "${BIJUX_UI_OFFLINE:-0}" in
  0) ;;
  1)
    pin=.github/standards/bijux-ui.sha
    [[ -f "${repo_root}/${pin}" && ! -L "${repo_root}/${pin}" && ! -L "${repo_root}/.github" && ! -L "${repo_root}/.github/standards" ]] || { echo 'ERROR: offline UI source requires a regular committed pin' >&2; exit 1; }
    [[ "$(git -C "$repo_root" show "HEAD:${pin}")" == "$ui_ref" && "$(cat "${repo_root}/${pin}")" == "$ui_ref" ]] || {
      echo 'ERROR: offline UI pin must match the committed consumer pin' >&2; exit 1;
    }
    if ! git -C "$repo_root" diff --quiet -- "$pin" || ! git -C "$repo_root" diff --cached --quiet -- "$pin"; then
      echo 'ERROR: offline UI pin must not have staged or unstaged changes' >&2; exit 1
    fi
    verify_args=(--retained-checkout "$ui_root")
    ;;
  *) echo 'ERROR: BIJUX_UI_OFFLINE must be 0 or 1' >&2; exit 1 ;;
esac
python3 "$ui_root/v1/tooling/verify_source.py" --source "$shared_root" --commit "$ui_ref" "${verify_args[@]}"
export BIJUX_DOCS_SOURCE_MODE=accepted-github BIJUX_DOCS_SOURCE_SHA="$ui_ref" BIJUX_DOCS_SOURCE_ORIGIN="$ui_origin"
if [[ "$mode" == "--check" ]]; then
  python3 "$shared_root/tooling/scripts/sync_mkdocs_hub.py" "$repo_root" "$shared_root" --check
  python3 "$shared_root/tooling/scripts/project_bijux_docs.py" "$repo_root" "$shared_root" --check
else
  python3 "$shared_root/tooling/scripts/project_bijux_docs.py" "$repo_root" "$shared_root" --preflight --include-config
  python3 "$shared_root/tooling/scripts/sync_mkdocs_hub.py" "$repo_root" "$shared_root"
  python3 "$shared_root/tooling/scripts/project_bijux_docs.py" "$repo_root" "$shared_root"
fi
python3 "$ui_root/v1/tooling/verify_source.py" --source "$shared_root" --commit "$ui_ref" "${verify_args[@]}"
echo 'Bijux docs synchronized from the accepted UI v1 source'
