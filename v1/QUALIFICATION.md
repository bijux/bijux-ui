# MkDocs qualification boundaries

The transferred renderer included tests for both Std-owned Make entrypoints
and UI-owned renderer behavior. The case-by-case split is recorded in
`tests/bijux-docs/generated/transferred-ownership.json`. Std owns the neutral
and Rust Make admission tests in [PR #464](https://github.com/bijux/bijux-std/pull/464);
UI owns the Material compiler and renderer tests. The Std fixture uses a
replaceable compiler and launcher, while UI tests exercise the real renderer.
All nine Std cases passed in the [hosted run](https://github.com/bijux/bijux-std/actions/runs/52783713104)
at reviewed head `1d15ffb9e2d4d4df89ae39ce97ce20feef8cbd0b`, merged as
`f3aaa610e341d7534d61bf370c8d43bb2549fb88`.
These checks do not by themselves establish accepted consumer publication.

The `commands` module supplies fixtures to other modules; the reported
top-level Python discovery count does not by itself establish separate
discovery of that nested module. Other imported test families and each supported
consumer require their own qualification. The generated shell browser matrix
is separately qualified as described below.

The generated Python modules have an explicit ownership inventory in
`tests/bijux-docs/generated/ownership.json`. With the generated test lock and
the documented Node runtime installed, run
`python -B v1/tests/source/generated_suite.py` and
`python -B v1/tests/source/generated_suite.py --source` from the repository root.
The commands write per-module reports under `artifacts/v1/generated-tests/` and
`artifacts/v1/source-tests/`. They reconcile the recorded test IDs, including
nested publication and artifact-validation cases, and refuse missing or
unclassified modules, empty or skipped suites, and test failures. Their default
exit status is nonzero while any module remains pending.
`--allow-pending` is available for partial local execution and still reports
qualification as incomplete. It is not a release or CI qualification. The
Std-owned cases and their hosted execution are separate from the UI inventory.

`generated/test_material_make_admission.py` now exercises the UI-owned Python
Make profile with a local source-authority stub. Separate UI source and Make
authority tests exercise authentication; this isolated Material suite does not
establish accepted-source provenance.
The public-origin Make suite also uses an isolated UI Make checkout, a real
MkDocs renderer and explicit source/compiler stubs. It checks origin handling;
it does not establish source authority or qualify the production renderer.
The renderer receipt suite reuses UI's local-Git checkpoint fixture. Its
stubbed fetch checks receipt behavior without proving remote source acceptance.
The command and embedded-report suites use a local projection fixture and
UI-owned Make profile. Their source-authority stub does not establish accepted
remote source provenance.

## Local browser comparison

The pinned Std snapshot and UI candidate each passed 162 generated-shell
cases across Chromium, Firefox, and WebKit, using phone, compact and desktop
profiles. Each aggregate checks a canonical inventory, shard results and
JUnit receipts. The UI candidate was commit
`aafb50835c8ed31dfc09b5fc5a0cb2b185f99067`; its renderer source was not
changed by this documentation. The browser containers recorded source-tree
hashes but could not resolve the linked worktree's Git head.

During concurrent tests, individual phone journeys timed out on both the Std
and UI sources. Isolated reruns passed. These results describe local generated
fixtures, not a deployed site or an independent accessibility assessment.

## Consumer source boundary

The isolated Hub comparison used local source verification. Its existing
shared documentation admission guard accepts a Std source and pin; it does
not establish acceptance of a UI source. That guard and consumer migration
remain separately owned. Existing Std pins and their recovery routes remain
valid, and no hosted or production change is implied by these tests.

## Dependency isolation

The lock check also examines ancestor module paths because Node can resolve
an unrelated engine outside the current checkout. A nested checkout may need
a clean container or independent checkout to run this check. Keep the other
checkout's dependencies intact. The lock and ancestor checks complement the
separate packed-artifact and runtime-image verification.

## Stylesheet cascade ownership

The cascade tests check the current stylesheet contract and pinned parser. The
contract still uses the historical `bijux-std` owner identity; passing these
tests does not establish the UI-owned shell contract. That boundary is tracked
in [#155](https://github.com/bijux/bijux-ui/issues/155).
