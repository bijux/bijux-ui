# MkDocs implementation

The files in `shared/bijux-docs` and `tests/bijux-docs` were imported from
`bijux/bijux-std` commit `0b6ccde80d91634f46a0ce2b75921868bae41f75`.
They retain the upstream directory layout and third-party notices.
The qualification targets in `makes/bijux-docs.mk` come from the same revision.

This snapshot is being qualified against the existing Std documentation path.
Std remains the maintenance source until the handover and consumer recovery
have been verified. Existing Std pins continue to identify Std revisions.
The imported test tree still requires its documented locked tools and generated
fixtures. A successful unit run alone does not establish browser parity.

## Experimental renderer path mapping

The separate [Starlight experiment](https://github.com/bijux/bijux-ui/pull/70)
remains at commit `bb46b533a7165fd920c7a55f74a7e9d6aa4b3a5a`. Its
`packages/core`, `packages/cli`, `tests`, and `tooling` paths correspond to
the same directories under `v2/`; its root package manifests correspond to
`v2/package.json` and `v2/package-lock.json`. Its browser modules, Starlight
renderer, and associated browser tests are experimental additions, not part
of the relocated native renderer. The root `CHANGELOG.md` remains the
repository changelog. Engine selection and the disposition of individual
experimental behaviors remain subject to the renderer decision in #72.
