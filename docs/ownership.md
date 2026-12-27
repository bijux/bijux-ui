# Documentation ownership and public scope

The public Hub introduces the Bijux family and directs readers to authoritative project material. Technical documentation explains how to use and maintain each product. Scientific reports and evidence carry their producers' methods, provenance and limitations. Maintainer material covers operations and decisions outside the public introduction.

## Responsibilities

| Surface | Content and claim owner | Rendering and publication |
| --- | --- | --- |
| Public Hub | The Hub owns the family overview and links. Each project owns claims about its work. | The Hub selects its sources, navigation, destination and publication scope. |
| Project and package documentation | The project owns guides, API and package descriptions. | The project selects a supported renderer and destination. Versioned technical hosting remains an option. |
| Scientific evidence and reports | The scientific producer owns interpretation, citations, rights, provenance, limitations and admission. | The producer controls artifact publication. A renderer preserves meaning without approving the science. |
| Maintainer material | The responsible repository owns operational guidance and access decisions. | Restricted inputs stay outside public builds and indexes. |

Bijux UI provides reusable presentation and documentation tooling. Its MkDocs line is intended to live in `v1`, and its Node and TypeScript line in `v2`. Until the MkDocs maintenance handover is qualified, the current bijux-std implementation remains the maintenance source. Existing pinned consumers retain their source identity and recovery path. A UI v1 handover and a site's decision to adopt v2 are separate decisions.

## Applying the boundary

At Hub revision `85651619bfb80388d0f3da94524d249fdbf56c93`, `docs/index.md` introduces the family and `docs/projects/bijux-pollenomics/index.md` links to the Pollenomics product guide, data system, report portal and repository. The Hub owns that introduction and those links. Pollenomics owns the linked materials and their scientific claims.

At Pollenomics revision `5d737153bc137dd51cb0a990bf7d483fdfe77e94`, `docs/public/pollenomics/foundation/index.md` describes its product boundary, while `docs/public/pollenomics/operations/installation-and-setup.md` documents installation. Those pages belong with the product's evidence and technical guidance. The repository also contains scientific data, reports and publication controls whose inclusion is decided by their owner. A Hub summary should link to authoritative material instead of reproducing its evidence.

A project may choose sections such as Home, Repository, Evidence Book, Scientific Domains, packages, Operations or Maintainer when they help its readers. These are optional. A compact Hub need not have scientific-domain sections merely because a scientific product uses them. A package may combine repository and package guidance when that makes navigation clearer.

## Public page budget

A small public presentation is the design direction. Ten pages per project is guidance, not a mandatory limit. Count canonical rendered content routes across selected packages, generated pages and locales when assessing a proposal. Keep redirects, static assets and non-content system pages in a separate inventory. Navigation visibility is not proof that a page is excluded from publication.

At the Hub revision above, the repository contains 27 Markdown files under `docs/`. This source count includes content not yet classified by publication scope and is not a count of deployed canonical pages. Pollenomics contains 545 Markdown files under `docs/` at the cited revision, including development material and several documentation surfaces. On 27 December 2026, the public Hub sitemap listed 27 URLs and the Pollenomics sitemap listed 451 URLs. Sitemap entries are an observed publication index, not proof of the complete deployable output or its canonical status. Neither source nor sitemap count establishes a removal decision.

Any future hard limit requires an explicit content-owner decision on scope and counting. Verify final rendered output, search and feeds against that decision. Preserve technical and scientific material at an appropriate owned destination, with an explicit disposition for changed URLs.

## Pilot scope

The initial UI comparison should use the pinned public Hub sources `docs/index.md`, `docs/projects/index.md` and `docs/projects/bijux-pollenomics/index.md`, their declared local assets and the navigation and redirects necessary to reach them. This subset is a local qualification target. Record missing dependencies, unsupported features and excluded routes rather than presenting the subset as the complete Hub.

Use a separately admitted Pollenomics example to evaluate scientific and technical needs. Its owner controls claims, source rights, report inclusion and interpretation. Broader Hub coverage, hosted preview, accessibility review and a production route change require their respective evidence and owner decisions.
