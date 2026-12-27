# Technical documentation consumers

A repository owns its technical prose, package contracts and release identity.
The UI can render an admitted Markdown subset and link to separately produced
API references; it does not replace a language-specific documentation generator.
The UI showcase exercises its own guides. Includes and executable snippets are
not required by the selected consumer below and are not introduced by this
pilot. Broader consumer and route qualification remains separate.

## Isolated Canon comparison

The pilot used the unchanged `review-expectations.md` page from Bijux Canon's
`v0.3.9` tag (`152c6acecd33f4e1f0ef47b814f6bce0e392757f`) and from the
recorded development revision `23607380b62f0fc8cb7137d0ebcedf773b57026b`.
A second development page, `package-ownership.md`, supplied a real code block.
These are selected pages, not a complete Canon documentation build. Their
source paths and historical citations remain owned by Canon; no page was moved
or deleted. The tag is an observed Git reference, not a declaration of current
support policy.

Freshly packed UI core and CLI packages were installed in an otherwise separate
consumer. Both versions built and checked at nested paths. The selected pages
exercised tables and Mermaid flowcharts, including chained edges, decision
labels and labeled edges. Browser checks in Chromium, Firefox and WebKit
compared the displayed and copied code against the source text.

A local pilot served the two checked sites under separate version paths and
added a version navigation overlay to the response. For the shared review page,
the switch retained its route in both directions. For the development-only page,
it explicitly linked to the tagged version's home. The overlay was an isolated
experiment; it is not part of the checked site artifact or a deployed hosting
service. A provider and release process have not been selected by this test.

`versionLink` is an opt-in helper for that navigation. Its caller supplies the
verified target-page inventory and, when preserving fragments, verified target
anchors. It returns the matching page, a same-page URL without an unverified
fragment, or an explicit home fallback. It rejects paths outside its narrow
same-origin directory-style route format. The helper does not discover releases,
verify inventories, infer redirects or authorize publication.

Structured callouts, disclosures and labeled sections are tested by the UI's
reading-component checks. Their admitted behavior is intentionally narrower than
arbitrary legacy extensions; ambiguous forms are refused. No private records or
producer-generated reference material were copied into this repository.
