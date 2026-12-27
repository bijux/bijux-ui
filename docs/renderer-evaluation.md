# Documentation renderer evaluation

The v2 native renderer remains the supported development interface. The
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

An independently built local v2 runtime image from revision
`2a9a809d9118d2a703940e9948a452ab06dc5860` ran as the non-root `node`
user. Its `/app` tree had no Astro, Starlight or SVGO package directories,
and Node could not resolve those packages there. The four native browser
bundle input graphs also excluded them. These observations do not constitute
a vulnerability scan of the image or an audit of all bundled JavaScript.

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

| Input | Native v2 | #70 adapter |
| --- | --- | --- |
| Full source tree | Refused an unclassified JavaScript asset. | Refused the same asset during source discovery. |
| Three selected pages | Refused unsupported Mermaid syntax in `index.md`. | Refused the build because Mermaid rendering had not been qualified. |

Both failures are explicit. Neither produces evidence of a publishable site,
route parity or a hosted preview. Required diagrams are tracked by
[#84](https://github.com/bijux/bijux-ui/issues/84), and configuration and
publication scope by [#83](https://github.com/bijux/bijux-ui/issues/83).
The existing MkDocs path is the rollback while those capabilities and the
real-site comparison remain unqualified.

As a scientific source control, the unchanged Pollenomics product-boundary
page at revision `5d737153bc137dd51cb0a990bf7d483fdfe77e94` was copied
alone into a minimal project. The native build refused its missing linked
pages; the adapter refused its unqualified Mermaid diagrams. This deliberately
incomplete input does not establish whether either renderer can build the
scientific documentation when its dependencies are included.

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

Before a final engine decision, compare actual build, check and preview
behavior on appropriately admitted Hub and scientific inputs at root and
nested paths. Record capability, licensing, performance, security and recovery
evidence, including the limits of each comparison. Keep #70 open until the
decision and its remaining work are accounted for.
