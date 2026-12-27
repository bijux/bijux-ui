# Documentation configuration and publication scope

A legacy configuration describes more than a source directory. Navigation,
exclusions, generated assets, plugins and publication hooks can change what a
reader receives. A native proposal is not permission to discard them. Each
repository owns its content and publication decisions; Bijux UI owns the
renderer and its admission checks.

## Observed consumers

The observations below use committed configurations as inert data. They do
not execute their hooks, import their Python tags, or establish the contents
of a deployed site. Each child configuration inherits its `mkdocs.shared.yml`.

| Consumer and pinned source | Source and configured destination | Observed routes | Unresolved publication behavior |
| --- | --- | --- | --- |
| [Hub](https://github.com/bijux/bijux.github.io/blob/85651619bfb80388d0f3da94524d249fdbf56c93/mkdocs.yml) | `docs`; `SITE_URL` with root fallback | 27 navigation pages and 26 redirects | Publication hook, search and autorefs plugins, theme overrides, styles and scripts. |
| [Core](https://github.com/bijux/bijux-core/blob/70435da598b9500b0780c95da9650e230bcda247/mkdocs.yml) | `docs`; `SITE_URL` with `/bijux-core/` fallback | 100 navigation pages; no redirect map observed | Publication hook, search, autorefs and revision-date plugins, theme assets, and a large exclusion/reinclusion set. |
| [Pollenomics](https://github.com/bijux/bijux-pollenomics/blob/5d737153bc137dd51cb0a990bf7d483fdfe77e94/mkdocs.yml) | `docs`; `SITE_URL` with `/bijux-pollenomics/` fallback | 101 navigation pages and 64 redirects | Three publication hooks, plugins, scripts, generated evidence and exclusion patterns outside the native subset. |

The repository trees or pinned Hub source lock contain the observed
navigation destinations and redirect targets as committed paths. This does
not verify their anchors, generated pages, deployed URLs or the completeness
of publication routes. The `SITE_URL` values above are declared fallbacks;
the environment used by an actual deployment may differ.

## Scope and classification

For each snapshot, the dry run mapped the declared title and source, proposed
additional candidates where representable, and kept the other fields pending.
It reported 34 pending fields for the Hub, 35 for Core and 42 for Pollenomics.
Proposed navigation or redirects have not been admitted merely because they
could be parsed. No plugin, hook, page or asset has been classified as obsolete
or approved for retirement by this comparison.

Hub and Core declare root-anchored exclusion forms that the native scope model
can represent. Against the pinned tracked documentation paths, native matching
agreed with MkDocs' `GitIgnoreSpec` matcher from pathspec 1.1.1 on all 71 Hub files and
all 396 Core files. The configured rules excluded 12 and 263 of those files,
respectively; Core's 111 rules include 99 file reinclusions. This is a
file-path comparison, not proof of equivalent generated output or publication
rights. The Core rules and destinations must be rechecked if its source changes.

Pollenomics declares recursive patterns outside the current native subset. The
analyzer reports that scope as unresolved instead of reducing it to a weaker
rule. Its `not_in_nav` setting is a navigation instruction, not evidence that
the named files are excluded from publication. In a controlled MkDocs 1.6.1
test, a page omitted from navigation was still emitted. The native mapping
therefore refuses that unsupported field rather than treating it as an
exclusion. Public, restricted and generated content cannot be fully classified
from these configuration snapshots alone.

Unanchored patterns also need care. For example, the MkDocs matcher applies
`badges.md` at both the root and nested directories; translating it to the
native root-only `/badges.md` would miss nested files. Such patterns are
currently refused until their full behavior can be represented and checked.

## Admission and recovery

Native admission requires a single declared authority and exact hashes for all
inherited configuration sources. Supported values must match the selected
native settings; unknown fields, unhandled plugins, hooks, stale sources and
missing required environment values stop the build. A controlled test binds
navigation, a redirect, an exclusion with a file reinclusion and a local
image together. It checks the generated search index for excluded content,
then confirms that a changed inherited file or a missing image invalidates the
output. Separate controls confirm that analysis does not run an executable
hook and that an unsafe scope mapping produces no site.

For scalar interpretation, 58 controlled values were compared with the
PyYAML loader used by MkDocs 1.6.1. All values accepted by the analyzer
matched the comparison; five non-finite or date values were refused. This
is a bounded regression sample, not a claim of complete YAML compatibility.

The isolated Hub qualification in [#89](https://github.com/bijux/bijux-ui/pull/89)
compared the existing Std-pinned MkDocs source with UI v1 and restored the
original local projection. A further local static-output rehearsal switched
from that 136-file MkDocs output to the reduced 39-file native comparison
and back, verifying every restored file hash. The native sample omits legacy
configuration and assets; the rehearsal proves restoration of those local
files, not parity, a hosted rollback or approval to migrate a consumer.

Keep existing consumer pins and the current MkDocs delivery until each owner
has resolved the relevant settings, generated inputs, publication scope and
recovery evidence. The native comparison and proposals are development tools,
not a portfolio-wide cutover decision.

Hub preview qualification remains with [#73](https://github.com/bijux/bijux-ui/issues/73),
content boundaries with [#75](https://github.com/bijux/bijux-ui/issues/75),
consumer-specific qualification with [#82](https://github.com/bijux/bijux-ui/issues/82),
and site adoption and recovery evidence with [#80](https://github.com/bijux/bijux-ui/issues/80).
