# Documentation deployment

The reusable `.github/workflows/deploy-documentation.yml` builds and publishes a
consumer's documentation through its GitHub Pages environment. A consumer's
`deploy-docs` workflow must be dispatched on `main` by its authorized IaC
publication actor and provide the immutable accepted main commit:

```yaml
name: deploy-docs
on:
  workflow_dispatch:
    inputs:
      accepted_commit:
        required: true
        type: string
permissions:
  contents: read
  checks: read
  pages: write
  id-token: write
jobs:
  publish:
    uses: bijux/bijux-ui/.github/workflows/deploy-documentation.yml@<accepted-ui-commit>
    with:
      accepted_commit: ${{ inputs.accepted_commit }}
```

Replace `<accepted-ui-commit>` with an accepted full commit SHA. The consumer
must retain its standards-projected publication admission script and IaC
controller identity variable, its accepted UI source pin, and UI-compatible
docs build and verification commands. The reusable workflow independently
fetches the pinned UI commit from accepted UI main history and exports
`BIJUX_UI_ROOT` and `BIJUX_UI_REF`. Publication commands must use those
variables; consumers whose Make targets require `BIJUX_STD_ROOT` need their
publication adapter refreshed before adopting this workflow. Admission checks
the caller, selected commit and required checks before the build. The workflow
validates the site path and verification result before uploading the Pages
artifact, and deploys using the consumer's `github-pages` environment.

The reusable workflow owns its `deploy-docs` concurrency group. The caller
must not declare the same group, since that can cancel the called workflow.
This interface does not itself authorize publication or establish consumer
compatibility; those require the consumer's existing admission and checks.
