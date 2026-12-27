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
