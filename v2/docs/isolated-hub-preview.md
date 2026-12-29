# Isolated three-route Hub preview

This is a local comparison of the owner-selected Bijux home, Pollenomics home,
and Nordic Evidence Atlas pages. It does not authorize a site deployment,
renderer migration, or retirement of any source or public route.

## Sources and projection

The Bijux home source is `docs/index.md` at
`bijux/bijux.github.io@85651619bfb80388d0f3da94524d249fdbf56c93`.
The Pollenomics home and Nordic Atlas sources are `docs/index.md` and
`docs/public/nordic-atlas/index.md` at
`bijux/bijux-pollenomics@cd3e2d08660a54eb7e329142613ca992ba1892f4`.
Their original SHA-256 values are respectively
`68c206a8bf835bf3106e06d7c85c5ffdcc229b5147727b6ed3bfb09fcc3119d6`,
`518033fe0ec8b935ece826dd57cfb80054fcbfb820df46b61563e9056b8edaed`, and
`e54c5a90029157388d288cbefe022d229ae291ab3948f10e30089cafa8f33a67`.

The preview projects only these three routes. Seventy-six links to omitted
pages are mapped to their existing public canonical destinations; the
[route mapping](isolated-hub-route-mapping.json) records each source and target.
The v2 projection also converts the MkDocs-specific quicklink wrapper into native
Markdown, removes its styling attributes, maps the map's direct link to its
public URL, and replaces its iframe with the explicit isolated-preview marker.
The projected Markdown SHA-256 values, in the same order, are
`6f3713450f123c8d87fdb70cf9c69d2d52743684a679be1805a50bc6f95af6e4`,
`c77d41e7f81cc01beef8470f6457da021fb692a7cf8278f6c1ae9765f1828282`, and
`d0db3f2a7ddcb226ed6800c600ef01b8ca5809089567e655277bc7d48ea6c1a4`.
This is a documented preview projection, not byte-identical authored source.

The map bundle contains 290 public source files, 80,100,346 bytes, from that
same Pollenomics revision. The [asset manifest](isolated-hub-map-manifest.json)
records their source blob identities, SHA-256 values, paths and byte counts.
Its SHA-256 is
`c2f13bad2c6dfab388fd5973783444f010f1d45e7c47ab4508a2ae4d3b9d02cd`.
The isolated preview verifies every admitted file before listening and serves
only the captured bytes on a separate loopback origin. The frame uses an opaque
`allow-scripts` sandbox. The asset origin allows cross-origin reads and must
therefore contain public-safe material only.

## Observations

On 29 December 2026, Node 24.21.0 and Chromium 159 on the same macOS host
rendered the three v2 pages at both `/` and `/preview/` using a 1440×1000 desktop viewport. Root canonicals matched
`https://bijux.io/`, `https://bijux.io/bijux-pollenomics/`, and
`https://bijux.io/bijux-pollenomics/public/nordic-atlas/`. The nested v2
preview intentionally had no canonical tags; all preview responses used
`noindex, nofollow`.

At both bases, search for `Nordic` returned 13 links, a result was opened and
Back/Forward returned to it. On a 390×844 viewport the first keyboard stop
was the skip link, which focused the main content; a heading fragment survived
direct navigation and reload. An omitted `/platform/` route returned 404,
while its public destination remained linked. The earlier v1 loopback
projection explicitly returned a 302 to the recorded canonical destination
for a represented omitted page; v2 does not claim that redirect behavior.
The map showed four country filters, five
markers and nine vector paths. The country hide/show controls worked. The
sandboxed map could not access the parent document. There were no failed local
requests or unhandled page errors; external requests were blocked. For each
page, respectively 7, 1 and 2 diagrams rendered to SVG with accessible source
references. These are represented controls, not a full accessibility,
scientific-validation, offline-basemap, help, or popup assessment. At a 390×844 mobile viewport the embedded map loaded,
but the country-filter summary could not be brought into the viewport for a
normal click. The authored page advises opening the atlas in its own tab on a
phone. The preview supplies a `noopener noreferrer` link to the same isolated
content; in a 390×844 Chromium window that tab loaded the map and all four
country filters, and the hide/show controls worked. Its opener was null and
local storage was unavailable under the response sandbox. Mobile controls
inside the embedded frame remain unqualified.

The v1 root comparison used the earlier signed inspection image
`sha256:a977c99a79191b6f1d4bfe1c92bbbaaae4031f572d9282ae6a26fffa2f7ad7cc`.
The v1 nested build used current inspection image
`sha256:5c22da6f15309b8e422b042f2f7a6451885e81a3b8a2694feaaa3de01cfb7f68`,
with network disabled and read-only source; its receipt revalidated. Both v1
bases rendered the same 7, 1 and 2 diagrams on the selected pages without
local request or page errors. The nested v1 canonicals include `/preview/`;
the v2 nested projection has none. The nested v1 comparison blocked its frame;
the interactive sandbox checks above are from v2. External map tiles and APIs
were blocked in both local observations. These two inspection images have held
advisories and are not supported releases.

For reproducibility, an output inventory is the SHA-256 of compact UTF-8 JSON
containing sorted `[relative_path, file_sha256]` pairs. The v1 root and nested
inventories are `6254166281a6537e963232833423d73d3d8a060ae19b14fb022d4ad9713bb158`
and `1fc91be64fc877854d8a84bdc2fe6c19368d73254b4413a3812dc455ceb83131`
(375 files each). The v2 root and nested inventories are
`0ca88a060848d298970b8f8b9bac918c5f7eae4f439293da6bf4c095d43e2ff6` and
`74b1a6ea7f0d4e7ea9200917d8219efedb75bf05615f2cc3216bd167386511aa`
(10 files each). The [v2 output inventories](isolated-hub-output-manifests.json) retain all
file identities. The local build reused an existing dependency installation
whose lockfile SHA-256 matched `f95822c8305c94e9de159c043e349d9d5e9cacf41ac1921d40c5d999fb6ca4e2`;
no fresh installation or published v2 artifact is claimed. No output contained a `CNAME` file.

A previously checked nested v2 build was re-served in a fresh pair of local
origins and passed the same three-route, search, history, map and isolation
controls. The two checked nested site trees were byte-identical. This is a
local preview recovery observation, not deployment restoration or recovery of
a supported published artifact.
