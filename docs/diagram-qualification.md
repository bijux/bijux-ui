# Diagram rendering qualification

The selected native v2 renderer admits a bounded subset of Mermaid source and
keeps the original source visible. Mermaid 12.4.1 renders admitted diagrams in
the browser in strict mode; DOMPurify 3.5.1 sanitizes the resulting SVG. The
admission rules reject directives, interactive links and unsupported or oversized
forms before rendering. Failed rendering leaves readable source and an explicit
message. A source fallback is not a rendered diagram.

The public-safe Hub Markdown sample at revision
`85651619bfb80388d0f3da94524d249fdbf56c93` contains 118 flowcharts (including three right-to-left), nine state
diagrams and three sequence diagrams, for a total of 130. A separate Pollenomics sample contains five flowcharts.
These are selected source inputs, not an inventory of every historical or
private document. Scientific interpretation and source rights remain with the
producer. The reduced Hub sample excludes original hooks, theme configuration,
redirects and other assets; it does not establish full site parity.

In the selected native build, the browser's `diagram-runtime.js` bundles the
Mermaid renderer, the DOMPurify sanitizer and the admission and label handling
code. It is included only on pages containing admitted diagrams. For the local
Node 24 Linux build used in this qualification it was 5,606,128 bytes, SHA-256
`9d1fc8ab226dca3ea2e97f65f22166ed45f5d206798df701276b66b3dc620cb1`.
This is an observation for that exact build, not a stable release checksum or
an assessment of the complete transitive license and security inventory.

The browser controls cover the admitted diagram types, source retention, the
no-script and failed-render paths, invalid directives and links, page limits,
label content, and external requests in the exercised fixtures. Rendered figures
have a type-specific accessible name and refer to the retained source for an
accessible description. Automated checks do not replace an independent
accessibility or security assessment. Exposing a sensitive preview remains
subject to the separate review and isolation requirements in the content trust
boundary. No scientific result is validated by rendering it.
