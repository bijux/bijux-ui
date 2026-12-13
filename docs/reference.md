# Documentation reference

The legacy reference is `bijux-std` GitLab main at commit `38f42c94bd0219c828083096673895790546d669`. The shared documentation shell contract is in `shared/bijux-docs/CONTRACT.md` at that revision.

The legacy system combines MkDocs Material rendering with shared navigation, palette persistence, diagram rendering, configuration validation and publication admission. Product repositories own content and identity. The contract also defines viewport and theme events, accessibility, assets and extensions. The current rendering slice implements a bounded subset; it does not yet implement these integration contracts or establish parity.

The reference source is MIT licensed; retained third-party material has its own notices and must be inventoried before reuse. Existing product publication stays on the legacy path.

## Focused legacy Make diagnostic

`node tooling/legacy-make-diagnostic.ts --reference <worktree> --node <node> --python <python> --output <new-directory>` runs the two original interactive-report Make reconstruction tests that timed out in an earlier hosted baseline. The reference must be a fresh, clean checkout of the pinned revision under `artifacts/worktrees/`; the new output directory must have an existing parent under `artifacts/` and be outside that checkout. The runner requires Node 24.21.0 and Python 3.13 with exactly the reference requirements lock installed. It checks the revision, tracked state and package versions again after the tests.

The tests retain their original 180-second subprocess deadlines. An outer 220-second limit stops the isolated process group if the test itself stalls. The output records each case, its exit, duration and log hash; a blocked preflight records both cases as not run. Existing output is never overwritten. `SIGINT` and `SIGTERM` stop the active process group and record remaining cases as not run.

While a case runs, the diagnostic samples its process group at 15-second intervals. It records process identifiers, parent identifiers, state, elapsed time, CPU use, wait channel and executable name, without command arguments. Samples are observations, not stack traces; the process listing may be unavailable or miss short-lived processes. The observer itself can add small timing overhead.

This is a focused diagnostic, not the complete browser or consumer qualification. A pass does not explain a failure on another operating system. Version and package-list checks do not independently verify all installed dependency bytes or prevent unrelated processes from modifying a checkout.

The manually dispatched **Legacy Make diagnostic** workflow prepares a separate pinned checkout and locked Python environment on Ubuntu 24.04, then runs the same two cases. It records setup outcomes and basic host resources and uploads the case report and logs even on failure. The workflow runs only from this repository's main branch and has read-only repository access. Its results are diagnostic observations, not a replacement for the full legacy baseline.
