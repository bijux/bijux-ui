# Publication validation ownership

`validate_site_routes.py` is the public command for checking an already built
artifact. It selects the site root and production URL, then combines route and
search qualification. Its command arguments and report schema remain stable; invalid inputs retain
explicit refusal diagnostics.

| Module | Responsibility |
| --- | --- |
| `routes.py` | Build the deterministic HTML inventory, combine document and graph checks, and emit route records. |
| `documents.py` | Parse HTML anchors, canonical and refresh declarations, responsive image candidates, inline SVG references and Material search configuration. |
| `destinations.py` | Resolve URLs against the selected artifact, distinguish neighboring published products and enforce public origin authority. |
| `redirects.py` | Admit explicit refresh destinations and traverse redirect graphs for cycles. |
| `resources.py` | Resolve stylesheet and SVG resource references against actual owned files and symbol IDs. |
| `style_references.py` | Tokenize stylesheet resource syntax with source positions. |
| `svg_references.py` | Interpret SVG resource declarations and standalone symbol inventories. |
| `sitemaps.py` | Reconcile canonical route membership and plain/compressed sitemap equality. |
| `search.py` | Validate the emitted index and worker against route and anchor ownership. |

The route coordinator owns qualification order. Parsing modules collect evidence;
URL resolution compares scheme, hostname and effective port without granting
credential-bearing URLs, then enforces production and artifact boundaries; graph validators consume
those facts. Resource parsing does not grant remote or neighboring-site authority.
Sitemap admission uses eligible canonical routes after redirect and noindex
interpretation. The supported sitemap is a namespaced `urlset` of direct `url`
entries, each with one plain `loc`; foreign extension locations never supply or
expand canonical membership. Robots exclusions require an exact case-insensitive
`noindex` token separated by commas or whitespace; missing attribute values do
not abort document parsing or silently exclude a route. Keep diagnostics in their original deterministic order, including
source positions and recorded exception observations. The `search_entries` counter
includes only structurally valid rows with owned HTML destinations and existing
anchors. Incomplete corpus diagnostics retain observed row counts. Per-document
configuration and worker checks continue when another input is malformed; a
partial count cannot make a failed search scope pass.

These checks inspect a local generated artifact. They do not fetch external sites,
run a browser, publish a site or certify live delivery. Missing, malformed and
private destinations remain refusals. An authored development-link exception
cannot authorize an automatic redirect or active resource.

Redirect cycles retain actual edge order and the closing hop. Their start is
normalized to the smallest route for reproducible diagnostics; cycle membership
is never alphabetically reordered into nonexistent edges. Shared tails do not
repeat a cycle.

The owning `v1/tests/source/artifact_validation` suite exercises deliberately
broken artifacts through this public qualification entrypoint. It is included
in the repository's source-unit discovery. Image and consumer-build checks live
alongside it under `v1/tests/source`; rendering and browser qualification belong
to the affected website candidate.
