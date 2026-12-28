# Bijux UI

Bijux UI is being developed as a shared documentation renderer and user interface for Bijux projects.

The existing documentation system remains authoritative while this product is developed and verified. No release or compatibility claim is made yet.

The [documentation ownership and public scope](docs/ownership.md) describes product boundaries and the initial Hub qualification target.

## Markdown rendering

From the `v2` directory with Node.js 24 and npm, run `npm ci`, `npm run build` and `npm test`. Render a Markdown file with `node packages/cli/dist/index.js render examples/showcase/index.md`. The renderer writes an HTML fragment to standard output; errors go to standard error and return a nonzero exit status.

After installing and building, run `npm run showcase` to build the multi-page example under `artifacts/showcase-previews/` and serve it on loopback. Stop the preview with Ctrl+C.

Core implementation is grouped by configuration, content, rendering, navigation, verification and browser behavior. The build rejects unexpected or stale files in the core output directory without deleting them; inspect those files before removing a known obsolete generated output.

This is an early, deliberately limited interface. It escapes authored HTML and does not implement a complete site, theme, navigation, configuration or legacy documentation parity.

## Static sites

For a project containing `docs/index.md`, `node packages/cli/dist/index.js build --project <project> --output artifacts/site` creates a new site in that project's `artifacts` directory. Markdown pages in non-hidden directories are rendered with directory routes; relative page links and anchors must resolve to discovered pages. Source symlinks, route collisions, unsupported path names and oversized trees are rejected. The output parent must already exist. The build refuses to replace an existing destination; choose a fresh destination for each build. Use `check --project <project> --site artifacts/site` to detect missing, changed, unexpected or stale output against the current source and supported configuration. A failed build attempt invalidates an older success for the same destination while preserving its files. An interrupted build can leave a lock; preserve the output and use a fresh destination rather than removing a lock while a build may still be running. Verification never initializes missing artifact/state directories or repairs invalid state. Explicit builds alone initialize managed state and emit a canonical schema-1 receipt bound to the absolute target and a generated UUIDv4 attempt. Missing, invalid, failed and interrupted state remain distinct refusals. Older renderer pins retain their original format; a changed renderer requires a fresh build rather than promoting an old receipt.

Optional documentation `title`, `source` and `base_path` settings select the site title, source directory and deployment prefix. Declare them in exactly one of `package.json` (`bijux.docs`), `pyproject.toml` (`tool.bijux.docs`), `Cargo.toml` (`workspace.metadata.bijux.docs` or `package.metadata.bijux.docs`), or `bijux.toml` (`docs`). The title must be a nonempty string of at most 200 characters; `source` defaults to `docs` and must resolve inside the project. `base_path` defaults to `/` and must be an absolute directory URL, such as `/preview/`. Multiple authorities, duplicate keys, manifests over 1 MiB and other documentation fields are rejected.

Projects containing legacy configuration are rejected unless an explicit native mapping is admitted. The renderer does not execute legacy hooks or silently ignore declared plugins or publication settings.

`bijux-ui inspect --project <dir> --source docs` produces a JSON inventory with content hashes and diagnostics across the source tree. It exits nonzero when an input or configuration needs attention; assets are conservatively reported as unverified until a full build checks them. Inspection does not produce a site, establish publication scope or replace build and browser checks.

`bijux-ui plan --project <dir>` runs the same strict preparation as a build without writing site output. It reports configuration identity, admitted legacy source hashes, source pages and routes, headings and references, resolved content links, copied resources and hashes of planned output files. External references are listed but not checked over the network. A plan is a snapshot and does not lock its inputs against later changes. The build receipt is created only by a successful build and is not included in this plan. Legacy configuration requires the explicit mapping described below.
Documentation source must be valid UTF-8; invalid bytes fail planning and builds instead of being silently replaced.

Native documentation settings may declare ordered navigation, for example:

```toml
[docs]
navigation = [
  { label = "Start", page = "index.md" },
  { label = "Guides", children = [{ label = "Preview", page = "guides/preview.md#usage" }] },
]
```

The same `navigation` array can be placed in the existing Node, Python or Rust documentation authority. Each entry has a label and either a relative Markdown page, optionally with a generated heading anchor, or nonempty children. Source path components admit ASCII letters, digits, hyphens and underscores. Heading anchors also admit Unicode letters, marks and numbers, as raw IDs or one URL-encoded component; links match the exact generated ID and use canonical percent encoding. A directory link requires its `index.md` source rather than a same-named flat Markdown file. Missing pages and headings fail planning and building. Navigation and all-pages labels are escaped literal text, including dollar sequences, quotes and markup-sensitive characters. The navigation tree controls presentation only; it does not exclude unlisted source pages or migrate legacy configuration.

Use `[docs.scope]` with an `exclude` array for explicit publication exclusions, for example `exclude = ["/private/**", "!/private/guide.md", "/internal.md"]`. Entries are root-anchored literal paths, complete subtrees (`/**`) or explicit file reinclusions (`!`). Other glob patterns and reincluded directories are rejected. A later exclusion cannot override an earlier file reinclusion. Excluded directories are skipped unless they contain a reincluded path. Excluded content and assets are not built or indexed, and links to excluded pages fail the build. The plan records declared rules, skipped and hidden entries, and rules with no directly observed match; a rule may be unobserved because a parent directory was skipped. Unsupported non-hidden inputs fail a strict plan or build unless explicitly excluded. This scope model does not yet describe every possible legacy publication rule.

Optional `[docs.identity]` settings include `site_url`, `description`, `author`, `repository_url`, `repository_name` and `edit_path`. Public URLs must use HTTPS and cannot contain credentials, queries or fragments. A site URL's path must equal `base_path`; source pages receive canonical URLs, and a repository with an edit path receives source and edit links. Per-page descriptions override the site description. Edit paths are relative directories without traversal.

Native settings can declare internal redirects, for example `redirects = [{ from = "old.md", to = "guides/preview.md#usage" }]` under `[docs]`. Both paths must be local Markdown paths; the target and any heading must exist. Colliding routes, excluded sources, redirect chains and external destinations are rejected. Redirect pages use an automatic refresh and an ordinary fallback link, work without JavaScript, and are omitted from the search index. When scripts are available, they also preserve an incoming fragment unless the target specifies one, and preserve a nonempty `h` search parameter of at most 4,096 characters. Without scripts, those incoming values are not retained. Their output and canonical target are included in the site plan.

Site building and inspection share the same parsed Markdown result for syntax checks, headings, diagrams, sanitized rendering and search text. Inspection exposes source-located headings, selected block types and Markdown and authored HTML references. Inline HTML and multiline Markdown references have no precise source line where the Markdown parser does not provide one. Reference extraction does not admit markup or establish resource safety, and extension nodes remain incomplete; this is not yet a complete structured-content model.
The inspection reference inventory reports source-relative targets as present, excluded, missing, external or unresolved. A present target only means an input exists: fragments, resource types, markup admission and deployed URLs are not verified. Ambiguous directory routes and HTML links whose output-relative meaning is unclear remain unresolved.
The inspection graph also records candidate source-to-output routes, path exclusions and collisions, plus resource references observed in parsed documents. These candidates do not authorize publication, and a resource with no observed references is not necessarily unused when inspection is incomplete.
Markdown-like prose inside HTML blocks and the legacy `markdown` attribute remain unsupported. CSS class names, HTML attributes and literal code do not by themselves count as Markdown syntax; the separate HTML admission checks still apply.
Definition lists and read-only task lists are supported in site content, including nested Markdown and local links. Task checkboxes are disabled and labeled; they do not save state or require JavaScript. Authored HTML form controls remain unsupported. Bounded indented callouts (`!!!`), disclosures (`???` and `???+`) and quoted content sections (`=== "Label"`) support nested Markdown. Content sections are presented as separate, initially open disclosures so all content remains readable without scripts; this is not an interactive tab widget. Unsupported attributes and other extension forms fail the build.

Recognized fenced code languages use build-time syntax highlighting; no highlighting script is sent to readers. Unlabeled, `text` and `plaintext` blocks stay plain. Unknown languages, highlighting failures and blocks larger than 65,536 UTF-8 bytes stay plain with a visible explanation. Diagram fences use the separate diagram policy. Copy controls appear for Markdown code blocks when JavaScript is available; if clipboard access fails, readers can select the unchanged code. Without JavaScript, code remains selectable. Line anchors and governed includes are not yet provided. Highlighting uses highlight.js under the BSD 3-Clause license, included with the dependency.

For a clean, pinned Git checkout, `node tooling/inspect-corpus.ts <checkout> <full-commit-sha> docs` verifies the revision and tracked/untracked state before and after inspection. Keep the checkout and diagnostic output separate; ignored files are not covered by Git status, so use a fresh checkout when establishing reference evidence.
Inspection fingerprints safely observed inherited MkDocs configuration, including malformed files, and records unavailable sources as unresolved. It rechecks captured configuration before returning. A source that changes during inspection invalidates its legacy scope or fails the inspection. This is not an atomic snapshot of the entire source tree.
To compare two saved corpus reports, run `node tooling/compare-corpus.ts <before.json> <after.json>`. The command requires the same revision, source directory and input fingerprint, and reports changes to diagnostic and reference inventories with occurrence counts. When both reports contain a site graph, it compares route and resource records too; otherwise the graph comparison is `null`. It describes differences; it does not decide whether they establish compatibility or constitute regressions.

`bijux-ui migrate --dry-run --project <dir>` analyzes `mkdocs.yml` and its local inheritance as data. It reports source hashes, effective field origins and a limited native proposal without running configuration code or changing files. The proposal includes labeled navigation when it fits the native contract and explains when it cannot be converted. Navigation and other unmapped settings remain pending, and the command exits nonzero. The report does not authorize a build with legacy configuration or establish migration equivalence.
The analysis uses YAML 1.1 scalar handling with compatibility checks for MkDocs' PyYAML conventions. Unsupported scalar resolutions, non-finite numbers, dates and integers outside the exact JavaScript range are rejected instead of being silently coerced. A parsed value remains an observation, not proof that the corresponding MkDocs setting has been mapped.

A project can deliberately select native behavior while retaining `mkdocs.yml` by adding a `legacy` mapping to its native documentation authority. Set `mode` to `native` and list every configuration source, in the order returned by the migration report, with its exact `path` and `sha256`. Admission supports matching `site_name`, `docs_dir`, labeled navigation, literal `exclude_docs` rules, a redirect-only plugin configuration and the site and repository identity fields above. Other plugins remain unsupported. A legacy `site_url` may use a declared uppercase `!ENV` variable and optional fallback; its selected value must match the native site URL on every plan and build. Do not place secrets in a public site URL. A changed source, mismatch, unsupported declared field, unresolved navigation or `mkdocs.yaml` fails planning and building. This is an explicit choice of native behavior, not proof of equivalence to legacy defaults, themes, plugins or rendering. A completed build receipt binds the selected source identities.

```toml
[docs]
title = "Example"
source = "docs"

[docs.legacy]
mode = "native"
sources = [{ path = "mkdocs.yml", sha256 = "<sha256-from-migration-report>" }]
```

Replace the placeholder with the exact digest, and include inherited sources before the child configuration when present.

Inspection identifies supported root-anchored legacy exclusions and explicit file reinclusions when every rule is understood, and reports declared navigation destinations that are missing or excluded. If an exclusion rule uses unsupported patterns, all scope stays unresolved instead of guessing. Navigation inspection does not validate anchors or external destinations. The overall publication scope remains unresolved even when some files are known to be excluded.

The legacy migration report also records ordered navigation sections and redirect declarations with their source file, alongside diagnostics for unsupported structures. These are retained as pending intent: neither the report nor inspection admits the destinations for publication or enables legacy configuration in a strict build.
Inspection checks simple Markdown redirect targets against the inventory and flags missing or excluded targets and output-route collisions. Other redirect forms stay unresolved; this is not a redirect implementation or a legacy equivalence check.

After a successful build, run `bijux-ui preview --project <dir> --site artifacts/site` to verify it and serve it on an automatically chosen loopback port. Add `--port <number>` to select a port. The preview supports the configured base path and byte ranges, and is intended for local development only. It verifies the site at startup; it does not watch inputs, so stop and restart it after changes.

For an incomplete source tree, `bijux-ui preview --diagnostic --project <dir> --source docs` serves a separate in-memory snapshot on loopback. It lists rendered documents, omitted inputs and diagnostics, and visibly labels every page as incomplete and not publishable. Links to included pages work; unavailable local links are disabled. Referenced local PNG, JPEG, GIF and WebP images are copied into memory only after source-hash and basic signature checks. Hidden and excluded inputs remain unavailable. The snapshot is limited to 200 documents, 20 MiB of rendered pages and 50 MiB of images, with a 10 MiB per-image limit. Other assets and navigation can be missing; scripts and external images are blocked by the preview's content policy. This diagnostic does not write a site or a build receipt and cannot pass the normal site check.
Pages whose only unsupported syntax is a Mermaid diagram can appear in the diagnostic snapshot with diagram source as text and a visible warning. Diagrams are not rendered there, including diagrams otherwise supported by strict builds; the original diagnostics remain visible. Other unsupported syntax or unsafe markup still prevents the affected page from appearing.
When supported, observed legacy navigation appears in a collapsible navigation tree. Only destinations and heading anchors present in the snapshot are links; unavailable entries remain visible but disabled. This presentation does not admit legacy configuration or establish publication scope. Navigation structures outside the supported bounded model are reported as unavailable in the preview.

The generated pages include a small native CSS theme and a skip link. Markdown tables support left, center and right alignment without permitting authored inline styles. Front matter supports string fields `title`, `description`, `audience`, `type`, `status`, `owner`, `last_reviewed` and `review_scope`; unknown fields, duplicate keys and aliases are rejected. The description is emitted as standard page metadata, and the review scope is preserved as authored metadata without verifying a review. A leading `---` is interpreted as front matter and requires a closing delimiter. A limited set of authored HTML tags and attributes is admitted only when sanitization does not change the effective markup; comments are omitted. Local PNG, JPEG, GIF and WebP files are copied with size limits and basic signature checks; SVG and other local assets are not yet supported. Mermaid fences support a bounded flowchart subset with plain or quoted labels and basic or labelled dotted edges, using a local browser runtime with source retained as a fallback; other diagram syntax and directives are rejected. Markdown inside HTML blocks, query-string links and some route forms are unsupported. Other unsupported extensions are not yet exhaustively detected. The check verifies the receipt, generated pages, runtime, copied images, stylesheet and local anchors; external destinations are not fetched. This is not an accessibility, browser, image-decoder security or concurrent-writer check, and does not provide an independent trust boundary for a malicious writer.

Each page links to a generated, script-free index of discovered pages. Labels use front-matter titles, then the first level-one heading, then the source path. Browser document titles use the front-matter title, then the first level-one heading, then the configured site title. A local search page matches up to ten case-insensitive terms against rendered main-content text and shows the first 20 results. Search needs JavaScript and a local HTTP server; its index contains the published page text, including code, and should be served as `application/json`. Builds fail if the search index exceeds 25 MiB. Legacy search and shell behavior are not yet supported.

Supported raster images are limited to 10 MiB each and 50 MiB in total per site. Signature checks do not replace image-decoder security checks.

Figure markup may contain local MP4 video, with controls and an accessible name required. Referenced label IDs must resolve to nonempty static text alternatives. Empty labels, label contents hidden from the name computation, and videos hidden from accessibility are refused; directly referenced hidden text can still supply a name. Multiple referenced labels are combined in declared order, and explicit `aria-label` remains supported. Build-time guards do not replace browser accessibility-tree verification. Local WebVTT caption and subtitle tracks require a kind, language and label; only one track may be default, and the host must serve WebVTT as `text/vtt`. MP4 files are limited to 10 MiB each and 50 MiB in total; WebVTT files are limited to 1 MiB each and 10 MiB in total. Basic signatures and UTF-8 checks do not validate media decoding, caption timing or accuracy. Remote media, autoplay and other formats are not supported. An accessible name or a caption file alone does not establish accessibility.

Flowcharts may declare standalone nodes and balanced subgraphs up to five levels deep; quoted labels may contain bounded angle-bracket placeholders alongside ordinary text. Brackets are restored as SVG text after sanitization; labels that cannot be matched reliably to their source retain the source fallback. This does not support general HTML or arbitrary Mermaid syntax.

Quoted flowchart labels may use the exact `<br/>` token between nonempty text segments. It creates a visual line break while retaining a readable word boundary in the SVG text. Other HTML and break-tag variants are not admitted by this rule; the diagram source remains available if rendering fails.
Flowcharts may also use bidirectional edges and quoted edge labels within the same bounded text rules.

The renderer also admits a limited sequence form with declared participants and text-only messages, and a limited state form with text-only transitions. Directives, links, styles, undeclared sequence participants and other Mermaid forms remain unsupported. These restrictions are not a general Mermaid parser or a substitute for independent security and accessibility review.

Build receipts include an identity for the installed core JavaScript, its package manifest, Node version and platform. A changed identity invalidates an existing output even when its visible HTML is unchanged. This identity records declared direct dependencies; it does not hash installed transitive dependency bytes or protect against a malicious writer.

Markdown footnotes support repeated references and labelled backlinks. Conflicting generated IDs cause the site build to fail; authored HTML inside a footnote remains subject to the same sanitization rules as other content.

Site builds reject recognized content-tab and admonition directives instead of presenting them as ordinary prose. This check is deliberately partial and does not detect every unsupported Markdown extension; syntax shown inside code remains literal.

Browser tests run separately with `npm run test:browser` after installing the Playwright Chromium, Firefox and WebKit runtimes. They exercise keyboard navigation and a narrow layout; they do not establish full accessibility or visual parity.

The diagram runtime rechecks every matching code block, including authored HTML, against the same bounded syntax and page limit before rendering. Rejected blocks remain visible as source with an explanatory message.

The supported flowchart subset includes bounded plain or quoted node labels, quoted decision-node labels, plain branch labels, and plain or quoted dotted-edge labels. Builds report the source path when document content is unsupported. Broader Mermaid syntax remains unsupported.

For wrapped diagram text, the runtime restores verified word boundaries in the accessibility text without adding visible glyphs. If a wrapped label cannot be matched to the source, the preview is refused and the source remains available.

## OCI build

The Dockerfile builds the same CLI for Linux from a digest-pinned Node base and runs it as a non-root user. `npm run test:oci` requires Docker and exercises an image with network disabled, a read-only source mount and a separate writable artifacts mount. The caller must provide a writable artifacts directory for the container user. An OCI candidate does not constitute a fully qualified release.

The manually dispatched OCI candidate workflow is restricted to the current verified `main` commit. Read-only jobs build and test the image; separate publisher jobs stage and promote the tested digest. The workflow checks the archive, image identity, source revision, workflow attempt, platform, provenance, SPDX SBOM and anonymous pull before promotion. A failed gate can leave a staging artifact; it does not qualify that artifact.

Dispatch requires an existing recovery image by digest, its source commit, and the workflow run and attempt that attested it. A read-only job verifies that evidence and exercises the recovered image before promotion. The promotion receipt records the tested candidate, recovery target and dispatching actors; workflow receipts are retained for 90 days and must be preserved elsewhere if needed longer. The candidate tag check refuses an observed conflicting digest and permits an identical retry. Registry tags are mutable: the check and write are not an atomic transaction, so a concurrent writer outside this workflow can still race them. Consumers should use the verified digest, and package write access should remain restricted. Candidate evidence does not imply legacy parity, consumer adoption or stable release approval.

## Source policy

`npm run check:source` examines tracked files for disallowed executable source extensions and shebangs outside TypeScript. It does not yet inspect executable commands embedded in declarative files, so it is only a partial language-policy check.

`npm run test:packages` packs both private workspaces and installs them in an isolated local consumer to exercise the core export, CLI, theme and stale-output check. It also checks the browser bundle without Node built-in polyfills. The packages are not published to a registry.
