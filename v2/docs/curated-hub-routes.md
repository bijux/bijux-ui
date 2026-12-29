# Curated Hub route inventory

The owner-selected local preview retains the following three pages. The source
identities, original and projected content hashes, and all 76 canonical link
replacements are recorded in the [projection mapping](isolated-hub-route-mapping.json).
The [root and nested output inventories](isolated-hub-output-manifests.json)
identify the builds observed in the [preview comparison](isolated-hub-preview.md).

| Preview route | Content owner and source | Source revision |
| --- | --- | --- |
| `/` | `bijux/bijux.github.io`, `docs/index.md` | `85651619bfb80388d0f3da94524d249fdbf56c93` |
| `/bijux-pollenomics/` | `bijux/bijux-pollenomics`, `docs/index.md` | `cd3e2d08660a54eb7e329142613ca992ba1892f4` |
| `/bijux-pollenomics/public/nordic-atlas/` | `bijux/bijux-pollenomics`, `docs/public/nordic-atlas/index.md` | `cd3e2d08660a54eb7e329142613ca992ba1892f4` |

All other pages are omitted from this preview, not declared retired. The
recorded links to omitted material point to its existing public destinations;
they do not authorize deletion or changes to those destinations. No
per-repository page budget has been agreed for this preview. The production
site and its source remain unchanged. On 29 December 2026, HTTP HEAD requests
to the 45 distinct mapped destination URLs returned successful responses
without redirects. That check does not verify destination content or fragments.

The route inventory test verifies both recorded output inventories, combines
the two source repositories, rejects duplicate destination routes and missing
built pages, and checks that projected external destinations use the intended
public origin. The route-identity tests cover Unicode and repeated headings,
stale fragments, directory references and path admission. Redirects accept only
admitted page destinations, so cycles and missing fragments are refused.

The renderer emits a sitemap only when an explicit canonical site URL is
configured. It contains admitted pages, including pages omitted from
navigation, but excludes redirect aliases and excluded pages. A root and
nested-base test builds a previously published page, excludes it, and checks
that the new output, search index and sitemap no longer contain it. Preview
builds without a canonical URL have no sitemap. This behavior describes the
renderer; the older inventories above remain evidence of their original builds.
