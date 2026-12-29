#!/usr/bin/env bash
# Build and admit the real Core documentation using an accepted UI source pin.
# The fixture is local to this run; it never writes to a remote or deploys a site.
set -euo pipefail
workspace="$(git rev-parse --show-toplevel)"
core_ref=7654eb3fe2530fbb9392b0a11d7f9d642a812b23
std_ref=85c95e0f936d10bfec6962a1cc756dfcbcf99388
ui_ref=ac4bd3bafb9c4695004968477110dd32cf0525df
core="${workspace}/artifacts/core-publication/source"
printf '%s\n' 'Core qualification: fetch exact consumer and source revisions'
mkdir -p "${core}"
git -C "${core}" init -q
git -C "${core}" remote add origin https://github.com/bijux/bijux-core.git
git -C "${core}" fetch -q --depth 1 origin "${core_ref}"
git -C "${core}" checkout -q --detach FETCH_HEAD
git -C "${core}" config user.name 'Bijux publication fixture'
git -C "${core}" config user.email 'fixture@bijux.invalid'
cd "${core}"
mkdir -p .github/standards
printf '%s\n' "${ui_ref}" > .github/standards/bijux-ui.sha
git add .github/standards/bijux-ui.sha
git commit -qm 'test(docs): select ui publication source'
fetch_source() {
  local name="$1" url="$2" revision="$3"
  local destination="${core}/artifacts/${name}"
  mkdir -p "${destination}"
  git -C "${destination}" init -q
  git -C "${destination}" remote add origin "${url}"
  git -C "${destination}" fetch -q --depth 1 origin "${revision}"
  git -C "${destination}" checkout -q --detach FETCH_HEAD
}
fetch_source ui-source https://github.com/bijux/bijux-ui.git "${ui_ref}"
fetch_source std-source https://github.com/bijux/bijux-std.git "${std_ref}"
export BIJUX_UI_ROOT="${core}/artifacts/ui-source" BIJUX_UI_REF="${ui_ref}"
export BIJUX_STD_ROOT="${core}/artifacts/std-source" PYTHONDONTWRITEBYTECODE=1
printf '%s\n' 'Core qualification: project and check UI source'
bash "${BIJUX_UI_ROOT}/v1/tooling/sync_docs.sh"
bash "${BIJUX_UI_ROOT}/v1/tooling/sync_docs.sh" --check
git add .bijux/docs-projection.json
git commit -qm 'test(docs): project accepted ui source'
GITHUB_SHA="$(git rev-parse HEAD)"
export GITHUB_SHA
shared="${BIJUX_UI_ROOT}/v1/shared/bijux-docs"
printf '%s\n' 'Core qualification: install admitted renderer'
python -B "${shared}/tooling/security/install_publication_renderer.py" --recipe history --python "$(command -v python)"
renderer="${core}/artifacts/docs/publication/python/bin/python"
builder="${shared}/tooling/security/publication_builder.py"
site_url=https://bijux.io/bijux-core/
site_dir=artifacts/docs/site
printf '%s\n' 'Core qualification: run consumer documentation checks'
command -v rg >/dev/null || { echo 'Core documentation checks require ripgrep' >&2; exit 1; }
make --no-print-directory docs-publication-check docs-mermaid-check check-badges readme-links-check DOCS_PYTHON_BIN="${renderer}"
build_command="${renderer} ${builder} build --config mkdocs.yml --site-dir ${site_dir} --site-url ${site_url}"
verify_command="${renderer} ${builder} verify"
printf '%s\n' 'Core qualification: capture source and render with admission'
"${renderer}" -B "${builder}" capture --config mkdocs.yml --site-dir "${site_dir}" --site-url "${site_url}" \
  --build-command "${build_command}" --verify-command "${verify_command}"
"${renderer}" -B "${builder}" build --config mkdocs.yml --site-dir "${site_dir}" --site-url "${site_url}"
printf '%s\n' 'Core qualification: check output and reverify admission'
make --no-print-directory docs-hygiene docs-navigation-check DOCS_PYTHON_BIN="${renderer}"
"${renderer}" -B "${builder}" verify
"${renderer}" -B - "${ui_ref}" <<'PY'
import json, sys
from pathlib import Path
record = json.loads(Path('artifacts/website-security/publication.json').read_text())
assert record['schema'] == 2
assert record['site_url'] == 'https://bijux.io/bijux-core/'
assert record['qualification']['source']['receipt']['standard']['sha'] == sys.argv[1]
print('Qualified real Core documentation against the accepted UI source; no deployment performed.')
PY
