# MkDocs qualification boundaries

The copied renderer includes tests whose fixtures also exercise Std-owned
Make, publication and verification interfaces. The local Python comparison
used a pinned Std snapshot for these interfaces; it is not an independent UI
qualification of those interfaces.

| Imported test module | Mixed boundary |
| --- | --- |
| `generated/test_common_renderer_admission.py` | Common and Rust Make entrypoints and renderer admission. |
| `generated/test_interactive_report_make.py` | Python Make dispatch and the interactive renderer fixture. |
| `generated/test_interactive_report_renderer.py` | Renderer behavior and the publication command fixture. |
| `generated/test_standalone_reader_renderer.py` | Passive reader rendering and the publication command fixture. |
| `generated/commands/test_publication_renderer_commands.py` | Renderer command checks and Std's site-verification fixture. |

The `commands` module supplies fixtures to other modules; the reported
top-level Python discovery count does not by itself establish separate
discovery of that nested module. Other imported test families and each supported
consumer require their own qualification. The generated shell browser matrix
is separately qualified as described below.

The generated Python modules have an explicit ownership inventory in
`tests/bijux-docs/generated/ownership.json`. With the generated test lock and
the documented Node runtime installed, run
`python -B v1/tests/source/generated_suite.py` from the repository root.
The command writes a per-module report under `artifacts/v1/generated-tests/`;
it refuses missing or unclassified modules, empty or skipped suites and test
failures. Its default exit status is nonzero while any module remains pending.
`--allow-pending` is available for partial local execution and still reports
qualification as incomplete. It is not a release or CI qualification. The five
mixed-boundary modules above remain pending until their fixtures and owners are
resolved; this inventory does not claim their assertions have passed.

`generated/test_material_make_admission.py` now exercises the UI-owned Python
Make profile with a local source-authority stub. Separate UI source and Make
authority tests exercise authentication; this isolated Material suite does not
establish accepted-source provenance.
The public-origin Make suite also uses an isolated UI Make checkout, a real
MkDocs renderer and explicit source/compiler stubs. It checks origin handling;
it does not establish source authority or qualify the production renderer.
The renderer receipt suite reuses UI's local-Git checkpoint fixture. Its
stubbed fetch checks receipt behavior without proving remote source acceptance.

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
