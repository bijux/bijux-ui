# Node and TypeScript renderer

From this directory, use Node 24 and npm to run `npm ci`, `npm run build` and
`npm test`. The build prepares an artifact link into the repository's root
`artifacts/v2` directory. An existing conflicting path is preserved and causes
the build to stop.

The repository [README](../README.md) describes the current CLI and its limits.
The MkDocs source and qualification material are maintained separately in
[the v1 directory](../v1/README.md).
