#!/usr/bin/env bash
# Exercise the contributor entrypoint from an isolated physical Git checkout.
set -euo pipefail
workspace="$(git rev-parse --show-toplevel)"
head="$(git rev-parse HEAD)"
parent="${workspace}/artifacts/v1/development-clean-checkout"
mkdir -p "${parent}"
run="$(mktemp -d "${parent}/checkout.XXXXXXXX")"
checkout="${run}/checkout with spaces"
git clone --quiet --no-local --no-checkout "${workspace}" "${checkout}"
git -C "${checkout}" checkout --quiet --detach "${head}"
printf 'owner: MkDocs contributor validation\npurpose: clean checkout and reader journey\nsource: %s\nrevision: %s\nretirement: retain validation evidence and retire after review\n' "${workspace}" "${head}" > "${run}/clone-record.txt"
cd "${checkout}"
unset BIJUX_STD_ROOT BIJUX_UI_ROOT NODE_PATH
export PYTHONDONTWRITEBYTECODE=1
python_bin="${pythonLocation:+${pythonLocation}/bin/python}"
python_bin="${python_bin:-$(command -v python)}"
mkdir -p "${run}/empty-path"
if env PATH="${run}/empty-path" "${python_bin}" -B -m v1.tooling.development quick > "${run}/missing-tool.log" 2>&1; then
  echo 'Missing-tool control unexpectedly succeeded' >&2; exit 1
fi
grep -q 'node is required' "${run}/missing-tool.log"
if make ui-test-install > "${run}/stale-command.log" 2>&1; then
  echo 'Stale root Make command unexpectedly succeeded' >&2; exit 1
fi
chmod -R a-w v1
"${python_bin}" -B -m v1.tooling.development setup
"${python_bin}" -B -m v1.tooling.development setup
"${python_bin}" -B -m v1.tooling.development quick
browser_options=(--engine chromium)
if [[ "$(uname -s)" == Linux ]]; then browser_options+=(--with-deps); fi
"${python_bin}" -B -m v1.tooling.development install-browsers "${browser_options[@]}"
"${python_bin}" -B -m v1.tooling.development browser
"${python_bin}" -B -m v1.tooling.development browser
count="$(find artifacts/v1/development/runs -path '*/browser/junit.xml' -type f | wc -l | tr -d ' ')"
test "${count}" -eq 2 || { echo 'Expected two retained reader receipts' >&2; exit 1; }
"${python_bin}" -B -m v1.tooling.development clean
count="$(find artifacts/v1/development/runs -path '*/browser/junit.xml' -type f | wc -l | tr -d ' ')"
test "${count}" -eq 2 || { echo 'Cleanup removed reader receipts' >&2; exit 1; }
test -z "$(find artifacts/v1/development/runs -mindepth 2 -maxdepth 2 -type d -name generated -print -quit)" || { echo 'Cleanup did not remove owned generated sites' >&2; exit 1; }
printf 'Clean-checkout evidence: %s\n' "${run}"
