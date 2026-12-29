#!/usr/bin/env bash
# Build and admit real consumer documentation using an accepted UI source pin.
# The fixture is local to this run; it never writes to a remote or deploys a site.
set -euo pipefail
workspace="$(git rev-parse --show-toplevel)"
consumer="${1:-core}"
case "${consumer}" in
  core) consumer_ref=7654eb3fe2530fbb9392b0a11d7f9d642a812b23 ;;
  gnss) consumer_ref=3b1d4c108b181b48b9d587abf3ab1ec6ec920d0d ;;
  *) echo 'Select core or gnss' >&2; exit 1 ;;
esac
std_ref=85c95e0f936d10bfec6962a1cc756dfcbcf99388
ui_ref=ac4bd3bafb9c4695004968477110dd32cf0525df
consumer_root="${workspace}/artifacts/${consumer}-publication/source"
printf '%s\n' "${consumer} qualification: fetch exact consumer and source revisions"
mkdir -p "${consumer_root}"
git -C "${consumer_root}" init -q
git -C "${consumer_root}" remote add origin "https://github.com/bijux/bijux-${consumer}.git"
git -C "${consumer_root}" fetch -q --depth 1 origin "${consumer_ref}"
git -C "${consumer_root}" checkout -q --detach FETCH_HEAD
git -C "${consumer_root}" config user.name 'Bijux publication fixture'
git -C "${consumer_root}" config user.email 'fixture@bijux.invalid'
cd "${consumer_root}"
mkdir -p .github/standards
printf '%s\n' "${ui_ref}" > .github/standards/bijux-ui.sha
git add .github/standards/bijux-ui.sha
git commit -qm 'test(docs): select ui publication source'
fetch_source() {
  local name="$1" url="$2" revision="$3"
  local destination="${consumer_root}/artifacts/${name}"
  mkdir -p "${destination}"
  git -C "${destination}" init -q
  git -C "${destination}" remote add origin "${url}"
  git -C "${destination}" fetch -q --depth 1 origin "${revision}"
  git -C "${destination}" checkout -q --detach FETCH_HEAD
}
fetch_source ui-source https://github.com/bijux/bijux-ui.git "${ui_ref}"
fetch_source std-source https://github.com/bijux/bijux-std.git "${std_ref}"
export BIJUX_UI_ROOT="${consumer_root}/artifacts/ui-source" BIJUX_UI_REF="${ui_ref}"
export BIJUX_STD_ROOT="${consumer_root}/artifacts/std-source" PYTHONDONTWRITEBYTECODE=1
printf '%s\n' "${consumer} qualification: project and check UI source"
bash "${BIJUX_UI_ROOT}/v1/tooling/sync_docs.sh"
bash "${BIJUX_UI_ROOT}/v1/tooling/sync_docs.sh" --check
git add .bijux/docs-projection.json
git commit -qm 'test(docs): project accepted ui source'
GITHUB_SHA="$(git rev-parse HEAD)"
export GITHUB_SHA
shared="${BIJUX_UI_ROOT}/v1/shared/bijux-docs"
printf '%s\n' "${consumer} qualification: install admitted renderer"
python -B "${shared}/tooling/security/install_publication_renderer.py" --recipe history --python "$(command -v python)"
renderer="${consumer_root}/artifacts/docs/publication/python/bin/python"
builder="${shared}/tooling/security/publication_builder.py"
site_url="https://bijux.io/bijux-${consumer}/"
site_dir=artifacts/docs/site
printf '%s\n' "${consumer} qualification: run consumer documentation checks"
if [[ "${consumer}" == core ]]; then
  command -v rg >/dev/null || { echo 'Core documentation checks require ripgrep' >&2; exit 1; }
  make --no-print-directory docs-publication-check docs-mermaid-check check-badges readme-links-check DOCS_PYTHON_BIN="${renderer}"
else
  "${renderer}" -B "${shared}/tooling/quality/markdown_table_guard.py" docs
fi
if [[ "${consumer}" == core ]]; then
  build_command="${renderer} -B ${builder} build --config mkdocs.yml --site-dir ${site_dir} --site-url ${site_url}"
else
  build_command="${renderer} -B ${builder} render --config mkdocs.yml --site-dir ${site_dir} --site-url ${site_url}; make docs-render-check docs-hygiene; ${renderer} -B ${builder} admit --site-dir ${site_dir} --site-url ${site_url}"
fi
verify_command="${renderer} -B ${builder} verify"
printf '%s\n' "${consumer} qualification: capture source and render with admission"
"${renderer}" -B "${builder}" capture --config mkdocs.yml --site-dir "${site_dir}" --site-url "${site_url}" \
  --build-command "${build_command}" --verify-command "${verify_command}"
if [[ "${consumer}" == core ]]; then
  "${renderer}" -B "${builder}" build --config mkdocs.yml --site-dir "${site_dir}" --site-url "${site_url}"
  make --no-print-directory docs-hygiene docs-navigation-check DOCS_PYTHON_BIN="${renderer}"
else
  "${renderer}" -B "${builder}" render --config mkdocs.yml --site-dir "${site_dir}" --site-url "${site_url}"
  make --no-print-directory docs-render-check docs-hygiene DOCS_SITE_DIR="${site_dir}"
  "${renderer}" -B "${builder}" admit --site-dir "${site_dir}" --site-url "${site_url}"
fi
printf '%s\n' "${consumer} qualification: check output and reverify admission"
"${renderer}" -B "${builder}" verify
"${renderer}" -B - "${ui_ref}" "${consumer}" <<'PY'
import json, sys
from pathlib import Path
record = json.loads(Path('artifacts/website-security/publication.json').read_text())
assert record['schema'] == 2
assert record['site_url'] == f'https://bijux.io/bijux-{sys.argv[2]}/'
assert record['qualification']['source']['receipt']['standard']['sha'] == sys.argv[1]
print(f'Qualified real {sys.argv[2]} documentation against the accepted UI source; no deployment performed.')
PY
