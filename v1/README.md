# MkDocs implementation

The files in `shared/bijux-docs` and `tests/bijux-docs` were imported from
`bijux/bijux-std` commit `0b6ccde80d91634f46a0ce2b75921868bae41f75`.
They retain the upstream directory layout and third-party notices.
The qualification targets in `makes/bijux-docs.mk` come from the same revision.

Bijux UI v1 owns new maintenance of the MkDocs implementation. Existing Std
snapshots and their pins remain supported while consumers adopt UI separately;
a UI commit never changes the meaning of an existing Std pin. The current
consumers may select UI source for publication using an explicit UI pin.
That option does not by itself migrate a consumer or deploy a site.
The imported test tree still requires its documented locked tools and generated
fixtures. A successful unit run alone does not establish browser parity.
The [consumer inventory](CONSUMERS.md) records discovered Std pins and the
limits of that inspection. The [qualification boundaries](QUALIFICATION.md)
identify tests that still exercise Std-owned interfaces.

## Contributor checks

From the repository root, select Python 3.13.18, Node 24.21.0 and uv 0.11.17.
Git and npm are required. The full developer gate also requires GNU Make and Ruby with Psych.
On Linux, browser system packages can be installed with the optional
`--with-deps` flag; that operation may require system privileges.

```sh
python -m v1.tooling.development setup
python -m v1.tooling.development quick
python -m v1.tooling.development install-browsers --engine chromium
python -m v1.tooling.development browser
python -m v1.tooling.development install-browsers
python -m v1.tooling.development full
python -m v1.tooling.development clean
```

`setup` installs the exact Python and Node locks under `artifacts/v1/development`;
repeating it reuses a matching runtime. `quick` runs the reader unit tests and
focused Python controls. `browser` builds a source snapshot and runs one real
Chromium search journey. It prints the evidence directory, which retains its
source identity and JUnit report. `full` runs the current generated and source
Python inventories and the complete nine-project generated-shell matrix. The
matrix allows two minutes per journey while retaining five-second assertions and
no retries. The broader browser programme, image publication and deployed-site verification have
separate qualification requirements; this command does not claim those results.

`clean` removes only unchanged, regenerable sites from successful reader or qualification runs
when their captured source still matches. It retains source snapshots, reports,
runtimes, changed files and failed-run evidence. Concurrent contributor commands
are refused rather than sharing a mutable runtime. Run `install-browsers` without
`--engine` to install all three engines for the full matrix.

The UI v1 team owns the retained historical `makes/bijux-docs.mk` adapter.
It is not a root Make entrypoint; the clean-checkout control verifies that the
former bare command fails and exercises the contributor entrypoint instead. Its
remaining historical browser integrations are tracked by [#140](https://github.com/bijux/bijux-ui/issues/140).

`tooling/verify_source.py` compares a source directory with the complete
GitHub tree for an exact commit. It checks that the commit is in main history.
For an open pull request, `--pull NUMBER` verifies the current head as a
candidate instead; candidate verification does not establish release or
consumer authority. The command uses the public GitHub API; `GH_TOKEN` is optional.

The snapshot includes 158 renderer files and 266 test files. The independent
Node unit check covers 547 tests. A local Python comparison ran 174 tests on
each source tree with the same locked environment. Mixed integration tests
used other Std Make and verification helpers from the same pinned revision;
they do not establish that those interfaces have transferred to UI.

## Internal renderer package

The renderer and its shell resources can also be built as a local wheel without
publishing to a package registry. From the repository root, with `uv` available:

```sh
mkdir -p artifacts/v1/renderer-wheel
python -B -m v1.tooling.distribution.package --output artifacts/v1/renderer-wheel
```

The output directory must be empty. Install the wheel into an isolated Python
environment together with the hash-locked runtime requirements in
`shared/bijux-docs/security/runtime/requirements.lock`. The
`bijux-mkdocs` command and `python -m bijux_mkdocs.consumer` expose the same
build and check arguments as the image adapter. This locally built wheel has no
accepted-release provenance; installing it does not authorize publication.
The `v1/tests/source/package_consumer.sh` check builds the wheel, verifies the
installed resources and exercises independent root and nested sites.

For optional shared navigation, keep a JSON file inside the authored input with
`schema: 1`, a display `label`, and ordered `links` containing `key`, `label`,
and an absolute HTTP(S) `url`. Supply its input-relative path with
`--directory navigation.json` to both build and receipt verification. The
receipt binds its bytes; no network fetch or directory membership is required.

For a standalone site, start from an exact UI source revision and install the
wheel into a Python 3.11 environment. The input, output and scratch directories
must be separate; input is never modified.

```sh
git clone https://github.com/bijux/bijux-ui.git ui
git -C ui checkout --detach FULL_UI_COMMIT_SHA
mkdir -p ui/artifacts/renderer-wheel site/input/docs site/scratch
(cd ui && python3 -m v1.tooling.distribution.package --output artifacts/renderer-wheel --revision FULL_UI_COMMIT_SHA)
python3.11 -m venv site/python
uv pip sync --python site/python/bin/python --require-hashes ui/v1/shared/bijux-docs/security/runtime/requirements.lock
uv pip install --python site/python/bin/python --no-deps ui/artifacts/renderer-wheel/*.whl
printf 'site_name: Research notes\nsite_url: https://example.org/notes/\ntheme:\n  name: material\n' > site/input/mkdocs.yml
printf '# Research notes\n' > site/input/docs/index.md
site/python/bin/python -m bijux_mkdocs.consumer --input "$PWD/site/input" --output "$PWD/site/output" --scratch "$PWD/site/scratch" > site/receipt.json
site/python/bin/python -m bijux_mkdocs.consumer --input "$PWD/site/input" --output "$PWD/site/output" --scratch "$PWD/site/scratch" --check "$PWD/site/receipt.json"
```

Replace the example URL with the site's public root, including any nested
prefix. Select a real full commit SHA. `--revision` refuses changed, missing or
untracked renderer inputs; without it the wheel records no source revision. A
build receipt verifies its inputs and output locally; it is not a release or
publication authorization.

## Source projection into an existing consumer

Select a full commit in the GitHub `bijux/bijux-ui` main history and check out
that exact commit in a clean UI source directory. From the consumer Git root:

```sh
export BIJUX_UI_ROOT=/path/to/bijux-ui
export BIJUX_UI_REF="FULL_UI_COMMIT_SHA"
export BIJUX_STD_ROOT=/path/to/bijux-std
bash "$BIJUX_UI_ROOT/v1/tooling/sync_docs.sh"
bash "$BIJUX_UI_ROOT/v1/tooling/sync_docs.sh" --check
```

The entrypoint verifies the UI checkout and the complete renderer tree against
GitHub before projecting. Public GitHub API access is required for source
verification; `GH_TOKEN` may be supplied to increase the API rate limit. `BIJUX_STD_ROOT` provides the original Std Git objects needed to
verify previously projected files; its origin must match their recorded origin.
The UI projection does not replace or delete Std-owned Python Make profiles.
Keep the original Std pin and deployable site for recovery. To opt into the
UI publication source, commit `.github/standards/bijux-ui.sha` containing the
same full SHA and fetch the checkout under the consumer's `artifacts/`. The UI
publication builder uses that pin with `BIJUX_UI_ROOT` and `BIJUX_UI_REF`; its
existing capture, build, admission and verification commands remain separate
from projection. A checkout, pin or successful projection alone does not deploy
a site.

## Python documentation Make interface

Python consumers can replace their prior documentation Make include with
`$(BIJUX_UI_ROOT)/v1/makes/python/root/docs.mk`. The existing Python Make
variables, preparation targets and `docs`, `docs-check`, `docs-serve` and
`docs-deploy` interface remain available. Set `BIJUX_UI_ROOT` and
`BIJUX_UI_REF` to the same accepted source and commit the matching UI pin in
the consumer. Route its documentation synchronization target through
`v1/tooling/sync_docs.sh` before using the interface.

The adapter verifies its Make files against the selected UI commit and resolves
the source verifier, Material compiler and URL validator from that source. It
refuses a conflicting shared-docs override.
`docs-deploy` does not publish: use the separately reviewed publication workflow.
The selected Python environment must satisfy the UI renderer's admitted Material
runtime; a consumer's different dependency lock is not automatically qualified.

## Retained offline source

After verifying and materializing the exact UI source online, retain a physical
Git checkout without external object alternates. Retain its Git objects and the `refs/remotes/origin/main` history that contains the selected
commit. Commit the same full UI SHA in `.github/standards/bijux-ui.sha` in the
consumer. Then `BIJUX_UI_OFFLINE=1` allows the source projection and `--check`
commands above to run without GitHub access or credentials. A missing historical
projection object is refused rather than fetched. Retain the earlier Std checkout
when it is still needed to verify a prior Std-owned projection.

Offline verification binds every renderer file to the pinned Git commit and
checks ancestry against the retained local main-history reference. That reference
and the initial source materialization must already be trusted; offline mode does
not establish the current live GitHub main state. Publication capture and full site admission continue
to require online source verification and their separate checks; they refuse
`BIJUX_UI_OFFLINE=1`.

## Real consumer publication qualification

The manually dispatched `MkDocs unit checks` workflow includes a native Linux
Core or GNSS publication proof. It checks out Core `7654eb3fe2530fbb9392b0a11d7f9d642a812b23`
or GNSS `3b1d4c108b181b48b9d587abf3ab1ec6ec920d0d`,
selects UI `ac4bd3bafb9c4695004968477110dd32cf0525df`, and uses the historical
Std source `85c95e0f936d10bfec6962a1cc756dfcbcf99388` only to verify earlier
projection ownership. A local fixture commit records the UI pin and generated
ownership. The workflow installs the frozen renderer and builds, admits and
verifies the selected documentation without publishing or changing the consumer. Results apply
to these exact pins; a later source requires its own qualification.

## Local Hub comparison

The public Hub at `85651619bfb80388d0f3da94524d249fdbf56c93` was
built locally with its original documentation pin and with copies of the
Std and UI sources named above. The Std and UI copies produced the same 136
files, including 54 HTML files, by SHA-256 comparison. Restoring the Hub's
original files reproduced all 136 original output hashes. The comparison used
the Hub's pinned direct Python requirements in one environment; transitive
dependencies were resolved at install time. Both projections used local
verification; they do not establish accepted UI source provenance, hosted
behavior, or browser parity. The original Hub pin was unchanged.

## Experimental renderer path mapping

The separate [Starlight experiment](https://github.com/bijux/bijux-ui/pull/70)
remains at commit `bb46b533a7165fd920c7a55f74a7e9d6aa4b3a5a`. Its
`packages/core`, `packages/cli`, `tests`, and `tooling` paths correspond to
the same directories under `v2/`; its root package manifests correspond to
`v2/package.json` and `v2/package-lock.json`. Its browser modules, Starlight
renderer, and associated browser tests are experimental additions, not part
of the relocated native renderer. The root `CHANGELOG.md` remains the
repository changelog. Engine selection and the disposition of individual
experimental behaviors remain subject to the renderer decision in #72.
