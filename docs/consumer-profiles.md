# Consumer profiles

These are isolated development comparisons of a local UI candidate. They do
not approve a site migration, establish a published UI release or authorize
changes to a consumer. Each producer owns its content, rights and destination.

## Inputs and observations

| Profile | Pinned source and admitted scope | Local observation | Remaining boundary |
| --- | --- | --- | --- |
| Hub | `bijux.github.io` at `85651619bfb80388d0f3da94524d249fdbf56c93`; 27 Markdown files and five raster assets | Native build and check passed at `/` and `/preview/`; a heading search was exercised in three browsers | Original plugins, theme, redirects and other files were excluded. The approved production route dispositions and hosted preview remain separate decisions. |
| Library | `bijux-canon` at `23607380b62f0fc8cb7137d0ebcedf773b57026b`; two unchanged technical pages and a local index | Native build and check passed at both bases; the package-ownership heading was reached in three browsers | This is not the complete Canon handbook or a published versioned destination. Canon owns its API references and source links. |
| Science | `bijux-pollenomics` at `4e0e9ce28c65fd7169242ade96c87e12c2f0dc51`; unchanged predictive-uncertainty and Neotoma taxonomy pages and a local index | Native build and check passed at both bases; an uncertainty heading was reached in three browsers | This is not the full scientific site. Producer-owned SVG, data, report and interpretation boundaries remain as documented in the scientific-content and evidence-boundary notes. |

The local v2 core and CLI tarballs came from this UI tree and were installed
together in a separate Node 24 Linux consumer with a fresh lock and no consumer
overrides. Their SHA-256 values were respectively
`7b3f08fe925fd3ab036179ee9caf06efe3f3c83a23b26cfee20fde23511546ca` and
`9caeb42eac61bd0975b12c7b455e517a1a92f82b9203b1e9e6d2474656db9622`.
The lock replay succeeded; `npm audit --omit=dev` returned zero reported
advisories on that run. That observation can change and does not cover every
build tool, image or future lock. The tarballs are local `0.0.0` candidates,
not published release identities or attestations.

Root and nested builds used identical recorded source and image hashes for each
profile. Changing a copied source made the old output fail its check; restoring
the copy allowed that output to pass again. The browser runs used a separate
local build of the same selected inputs and package candidate. No hosted
consumer, shared-origin isolation, production cutover or remote rollback was
tested in this comparison.

## Migration and recovery

- **Hub:** retain the current Std pin and deployed site while the owner decides
  the retained routes, omissions and an isolated preview. The earlier v1
  same-renderer comparison and restoration are recorded in `v1/README.md`.
- **Library:** retain the producer's existing handbook and versioned source.
  Evaluate a candidate on its approved scope before changing links; restore the
  prior producer destination if a separately approved migration fails.
- **Science:** retain the existing Pollenomics source, report and publication
  paths. Admit only reviewed inputs with their rights and provenance; revert any
  separately approved link change to the producer's prior destination on failure.

UI v1 owns new MkDocs maintenance, while existing Std-pinned consumers continue
on their recorded pins. UI v2 remains a distinct Node renderer. No consumer is
silently switched between them, and neither these local tests nor this note
establishes a qualified GHCR publication. Distribution, accessibility, hosting
and site-owner decisions remain with their respective work.
