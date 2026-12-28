# Node and TypeScript renderer

From this directory, use Node 24 and npm to run `npm ci`, `npm run build` and
`npm test`. The build prepares an artifact link into the repository's root
`artifacts/v2` directory. An existing conflicting path is preserved and causes
the build to stop.

The repository [README](../README.md) describes the current CLI and its limits.
The MkDocs source and qualification material are maintained separately in
[the v1 directory](../v1/README.md).

## Source and packed-consumer boundaries

First-party executable implementation is TypeScript. `npm run check:source` admits
TypeScript and named passive document, configuration, style and asset formats;
an unclassified implementation language is refused, even without a shebang.
`v2/examples/` is inert example data, not an executable implementation exemption.
Examples and imported fixtures must be regular, non-executable files without
shebangs. Imported data under `v2/tests/fixtures/imported/` requires a complete
`manifest.json` with schema `1` and a `files` array: each entry identifies `path`,
`sha256`, an immutable GitHub `source` URL containing the full commit SHA, and
`license`. Imported TypeScript bytes must use a data extension such as `.txt`,
so they cannot enter automatic test compilation or discovery. This records
original bytes and licensing; it does not authenticate an upstream publisher or make fixture code safe to execute. The source gate is
an ownership inventory, not a sandbox or arbitrary-code analysis. The MkDocs
line remains outside this renderer-specific gate.

`npm run test:packages` installs only the packed core and CLI into fresh host and
isolated consumers. Both run the same standalone typed scenario, with a fresh
lock, complete dependency audit, lock replay, API and CLI build/check/preview,
root and nested paths, local-resource and stale-input/renderer controls. Any
ancestor dependency tree or module-path override refuses the host qualification;
a passing isolated result cannot stand in for the host result. Raw commands,
versions, dependency trees, named outcomes and elapsed observations are retained
under repository artifacts. Timing observations are not performance guarantees.

## Document routes and heading identities

The renderer admits relative `.md` paths with ASCII letters, digits, underscores
and hyphens in their names and directories. Discovery and inspection use the
same path rule; inspection still reports excluded or unsupported inputs without
authorizing publication. A directory link such as `guide/` requires
`guide/index.md`; a flat `guide.md` alone does not establish that destination.

Navigation, redirects and version links accept raw Unicode heading IDs or one
URL-encoded component, including repeated-heading suffixes. They decode once,
match the exact rendered ID without Unicode normalization, and emit the same
encoded destination as heading search. Malformed or nested encoding and path
separators are refused; missing heading targets cannot become navigation or
redirect destinations. Version switching preserves a heading only when the
target-version inventory names it, otherwise it retains the documented page
or home fallback. Source filenames and version base paths remain under their
existing path restrictions.

These are local renderer contracts. Curating real Hub routes, cross-repository
publication, hosting, and site adoption still require their owners' decisions
and separate output and deployment evidence.

## Continuing advisory evidence

The read-only `Node continuing advisories` workflow runs daily and manually on
current main, independently of pull requests. It records the complete workspace
lock (including development, optional, peer and workspace dependencies), fresh
packed-consumer graphs, pinned Actions, and separate Linux AMD64 build and
runtime image scans. The `build` Docker target retains build-only tools; pruning
occurs in a separate production-dependency target before the runtime copy.
Actual esbuild input metadata maps bundled dependencies back to the complete
lock audit and compares bundle hashes to runtime bytes. A runtime package scan
alone cannot establish browser-bundle coverage.

The reviewed `tooling/advisories/node-releases.json` inventory also keeps earlier
immutable candidates under continuing image scans. These remain limited
candidates, not supported releases. Scanner findings, warnings, missing scopes
or unavailable consumers hold promotion; there is no automatic exemption or
release retirement. Reports retain raw scanner failures and database identities,
lock hashes, dependency trees, packed bytes, browser inputs and elapsed consumer
observations. The promotion job receives the original receipt through a separate
small artifact and verifies the build job's SHA-256, exact source and image ID,
all scopes and the retained-image inventory. Every scope, scan and database must
be at most 24 hours old. Current-main admission and freshness are checked again
after candidate-tag inspection, immediately before creating a tag. Existing
conflicting tags are never overwritten. Read-only evidence collection and an
eligible promotion are separate outcomes; this interface grants no production
deployment, visibility change or cross-renderer selection.
