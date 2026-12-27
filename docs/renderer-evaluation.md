# Documentation renderer evaluation

The decision is to retain the v2 native renderer as the single supported
development interface. The
Starlight adapter in [draft #70](https://github.com/bijux/bijux-ui/pull/70)
is an experiment and is not included in the default v2 packages.
Neither path is qualified to replace the existing Hub. UI v1 remains the
maintained MkDocs implementation; existing Std-pinned consumers keep their
current delivery path until they migrate separately.

## Consumer and source observations

On 27 December 2026, the core and CLI packages from #70 head
`bb46b533a7165fd920c7a55f74a7e9d6aa4b3a5a` were built from its committed
lock, packed, and installed into an otherwise empty Linux consumer with
Node 24.24.0 and npm 11.21.3. A fresh consumer lock, without overrides,
reported six moderate and three high affected packages in
`npm audit --omit=dev`; replaying that lock with `npm ci` succeeded. The
affected path includes core → Astro 7.5.1 → SVGO 4.1.0 → css-select and
css-what. This is a scanner observation, not an exploitability assessment.
Workspace-only overrides do not establish the graph installed by a consumer.

The same packed-consumer procedure for the native packages at main commit
`cfea69733e83fd01677388d8d1a56eeb7948cb1a` reported zero vulnerabilities
and a successful lock replay. Its generated consumer lock did not contain
Astro, Starlight or SVGO. An audit is time-dependent and does not establish
the safety of bundled browser assets or an image by itself.

The updated native packages at candidate revision
`1b936af2bb68ef0c22e7fba292ea5ecfeb5f8101` also passed a fresh consumer
audit, lock replay, CLI build and check. A local v2 runtime image built from
that revision ran as the non-root `node`
user. Its `/app` tree had no Astro, Starlight or SVGO package directories,
and Node could not resolve those packages there. The four native browser
bundle input graphs also excluded them. These observations do not constitute
a vulnerability scan of the image or an audit of all bundled JavaScript.
The engine-boundary tests passed, and the boundary rejected the exact #70
lock because it contains Astro while the independent native and MkDocs locks
passed. There is no supported Starlight artifact in this change; the boundary
does not qualify or publish that experiment.

The comparison used the public Hub source at revision
`85651619bfb80388d0f3da94524d249fdbf56c93`. The full input was its
`docs/` tree. The selected input contained the three source pages identified
in [the ownership decision](ownership.md#pilot-scope). Both used a minimal
native configuration; inherited MkDocs configuration, navigation and
redirects were not mapped, and missing dependencies were not silently added.
Consequently these are admission observations, not equivalent Hub builds.
The full tree contains 27 Markdown pages and 130 Mermaid fences: 118
flowcharts, three sequence diagrams and nine state diagrams. The selected
three pages contain 16 flowcharts. Native inspection identified unsupported
syntax in ten of those selected diagrams; all ten contain authored `<br/>`
label breaks. This correlation does not establish that accepting those breaks
alone would qualify the diagrams, and the count is not a browser rendering or
accessibility assessment.

The full-tree inspection's observed Markdown references connect the three
selected pages to all 27 Markdown sources transitively. This is an inventory
of observed links, not a complete publication or dependency graph. A strict
three-page build therefore cannot be assumed to retain its local links without
an explicit decision about their destinations.

| Input | Native v2 at the recorded main baseline | #70 adapter |
| --- | --- | --- |
| Full source tree | Refused an unclassified JavaScript asset. | Refused the same asset during source discovery. |
| Three selected pages | Refused unsupported Mermaid syntax in `index.md`. | Refused the build because Mermaid rendering had not been qualified. |

Both failures are explicit. Neither produces evidence of a publishable site,
route parity or a hosted preview. Required diagrams are tracked by
[#84](https://github.com/bijux/bijux-ui/issues/84), and configuration and
publication scope by [#83](https://github.com/bijux/bijux-ui/issues/83).
The existing MkDocs path is the rollback while those capabilities and the
real-site comparison remain unqualified.

The candidate in this pull request expands the bounded diagram forms and was
also tested with all 27 unchanged Markdown pages and five PNG files from the
same Hub source. The native public CLI built and checked this reduced corpus
at both `/` and `/preview/`; source hashes matched between those runs. In
local browser previews at both paths, Chromium, Firefox and WebKit rendered
all 130 diagrams with the checked labels present, no observed external
requests and no SVG script or foreignObject elements. A separate reduced
fixture of five unchanged Pollenomics diagrams also rendered in those three
browsers. These observations are not a complete accessibility or security
review, or scientific validation.

The native core's direct runtime packages declare MIT, ISC or BSD-3-Clause
licenses. Its bundled Mermaid 12.4.1 declares MIT; DOMPurify 3.5.1 declares
MPL-2.0 or Apache-2.0. The tested Astro, Starlight and SVGO packages declare
MIT. The comparison's MkDocs and Material distributions declare BSD-2-Clause
and MIT respectively. These are package metadata observations, not a complete
transitive or bundled-asset license audit; distribution qualification remains
with [#85](https://github.com/bijux/bijux-ui/issues/85).

The reduced corpus deliberately excludes the Hub's legacy JavaScript, styles,
templates, plugin configuration and redirects. It uses minimal native
settings rather than the Hub's inherited MkDocs settings. The existing UI v1
MkDocs qualification built the full Hub with its original configuration;
the v2 experiment does not establish equivalence to it. The v2 nested output
contained 39 files, including 29 HTML files; the earlier v1 build contained
136 files, including 54 HTML files. The differences have not been accepted
as a production migration. Reconcile configuration, routes, assets and
publication scope under their existing issues before claiming parity.

### Comparison with MkDocs

On the same local machine, native v2 and MkDocs 1.6.1 with Material 9.7.7
were built from identical copied inputs. The full comparison contained the
27 Hub Markdown pages and five PNG files. The small comparison contained two
unchanged Hub standards pages and a synthetic index linking them. Per-file
hashes matched across engines and base paths. Each engine built both samples
at `/` and `/preview/`; native `check` passed for all four builds, and
MkDocs built with `--strict`. These minimal configurations do not reproduce
the original Hub configuration or establish a published site.

| Sample and base path | Native build | MkDocs build | #70 adapter |
| --- | ---: | ---: | --- |
| Full, root | 0.77 s | 1.41 s | Refused unqualified diagrams |
| Full, nested | 0.48 s | 0.64 s | Refused unqualified diagrams |
| Small, root | 0.25 s | 0.33 s | Refused unqualified diagrams |
| Small, nested | 0.25 s | 0.34 s | Refused unqualified diagrams |

The adapter was exercised through its internal experimental interface on
the same hashed source files; it did not produce a site in any of the four
cases. The successful timings are single elapsed runs with different runtime
and caching conditions, not a performance ranking. For the full nested sample, native generated 39
files (11,936,414 bytes); MkDocs generated 79 files (10,277,266 bytes).
Outputs include different assets and features. With external requests blocked,
the minimal Material configuration attempted to fetch Google Fonts and a
Mermaid runtime from unpkg in Chromium, Firefox and WebKit. This observation
does not describe the separately qualified UI v1 configuration. The native
local preview of the reduced full sample made no observed external requests.
The full comparison produced the same 27 content HTML paths in both engines;
native additionally produced its search and site-index pages, while MkDocs
produced a 404 page. The small comparison shared three content HTML paths.
Path equality alone does not establish navigation, search or redirect parity.

A read-only native migration analysis of the pinned pilot's inherited
`mkdocs.shared.yml` and `mkdocs.yml` reported two mapped and 34 pending
fields, and correctly returned an incomplete result. Pending fields included
navigation, plugins, hooks, styles and scripts. The analysis did not execute
the hooks; it does not by itself establish a safe or equivalent mapping.

The originally selected three Hub pages were also tested alone at both base
paths. The updated native build refused a missing local page; MkDocs strict
builds aborted with 40 missing-link warnings. The #70 adapter refused its
unqualified diagrams. Those results do not establish a working three-page
site; the required destinations and navigation need an explicit disposition.

The native path avoids an additional framework installation, but its bounded
admission rules, browser bundles, output verification and compatibility tests
must be maintained as source needs evolve. Adopting Starlight would add a
separate framework and dependency graph as well as the work of maintaining a
safe adapter and independent qualification. MkDocs remains available through
the maintained v1 line; existing consumers retain their pinned recovery path.

As a scientific source control, the unchanged Pollenomics product-boundary
page at revision `5d737153bc137dd51cb0a990bf7d483fdfe77e94` was copied
alone into a minimal project. The native build refused its missing linked
pages; the adapter refused its unqualified Mermaid diagrams. This deliberately
incomplete input does not establish whether either renderer can build the
scientific documentation when its dependencies are included.
An additional native inspection of the pinned Pollenomics `docs/public` tree
with a synthetic index reported unresolved inputs and document diagnostics;
the strict build refused a CSV input. No full scientific-site build is claimed.

For a complete single-page scientific documentation example, the unchanged
`pollenomics-data/overview/source-selection-and-refresh.md` from the same
revision was used as an isolated index. Its SHA-256 was
`2a2e0a763bdaed8641f1476c4683e6974301db37ba6b2a441434c7c88fbd7212`
in all comparison inputs. Native v2 built and checked it at both base paths;
MkDocs built it with `--strict` at both. Selected statements about admission,
refresh, uncertainty and denominators remained present in each output. In
native local previews, its four diagrams rendered in Chromium, Firefox and
WebKit at both paths, with checked labels present and no observed external
requests. The #70 adapter refused the same page at both paths because its
diagrams remain unqualified. This is a rendering observation, not verification
of the scientific claims.

## Disposition of the draft

The recorded draft commit and its branch remain available. A file's presence
in the draft does not mean its behavior has been accepted or merged.

| Draft file group | Existing coverage and disposition | Remaining owner |
| --- | --- | --- |
| `rendering/starlight/links.ts`, `site-links.ts` | Native route, anchor and redirect checks exist; compare edge cases before reuse. | [#74](https://github.com/bijux/bijux-ui/issues/74) |
| `resources.ts`, `css-resources.ts` | Native HTML admission exists; framework-generated HTML and CSS require independent resource controls. | [#75](https://github.com/bijux/bijux-ui/issues/75) |
| `discovery.ts` | Preview discovery checks are candidate-specific; a local result is not a hosted isolation claim. | [#73](https://github.com/bijux/bijux-ui/issues/73), [#75](https://github.com/bijux/bijux-ui/issues/75) |
| `project.ts`, `build.ts` | The adapter reads native settings but is not a supported public renderer; assess source and settings equivalence. | [#72](https://github.com/bijux/bijux-ui/issues/72), [#83](https://github.com/bijux/bijux-ui/issues/83) |
| `verified.ts`, `tooling/output-integrity.ts` | Native source-bound checks exist; compare rebuild and failure behavior before reusing adapter code. | [#81](https://github.com/bijux/bijux-ui/issues/81) |
| `browser/starlight-theme.ts` | Framework-specific runtime stays with the experiment; any shipped browser assets require separate qualification. | [#75](https://github.com/bijux/bijux-ui/issues/75), [#85](https://github.com/bijux/bijux-ui/issues/85) |
| `browser/mermaid-broker.ts`, `mermaid-client.ts`, `tests/browser/starlight-diagrams.spec.ts` | Isolation and browser test ideas are useful, but the draft does not qualify required diagrams. | [#84](https://github.com/bijux/bijux-ui/issues/84) |
| Root and core package manifests, `package-lock.json` | Keep the experimental dependency graph out of default artifacts; a producer override cannot qualify a consumer. | [#72](https://github.com/bijux/bijux-ui/issues/72), [#85](https://github.com/bijux/bijux-ui/issues/85) |
| Core, CLI, test and tooling TypeScript configurations; `tooling/build.ts`, `tooling/test-packages.ts` | The draft's internal imports and build changes do not establish the public package contract. Keep testing in an isolated consumer. | [#85](https://github.com/bijux/bijux-ui/issues/85) |
| `tests/starlight.test.ts` | Preserve the test intentions for sanitization, route and rebuild controls; do not treat internal adapter tests as public integration. | [#74](https://github.com/bijux/bijux-ui/issues/74), [#75](https://github.com/bijux/bijux-ui/issues/75), [#81](https://github.com/bijux/bijux-ui/issues/81) |
| `CHANGELOG.md` | The entry describes an unmerged experiment and is not a merged release record. | [#72](https://github.com/bijux/bijux-ui/issues/72) |

Before v2 is adopted by a site, compare actual build, check and preview
behavior on appropriately admitted Hub and scientific inputs at root and
nested paths. Record capability, licensing, performance, security and recovery
evidence, including the limits of each comparison. Keep #70 open until the
decision and its remaining work are accounted for.
