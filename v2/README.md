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
`license`. This records original bytes and licensing; it does not authenticate
an upstream publisher or make fixture code safe to execute. The source gate is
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
