# Build identity and recovery

The native builder binds its receipt to admitted documentation and local assets,
the effective configuration and pinned legacy configuration inputs, the
renderer identity and generated file hashes. Checking recomputes the admitted
site and requires the same complete output and a successful build attempt. Local
hashes detect differences; they do not authenticate a source, producer or human
approval. Unsupported legacy hooks and includes are not executed or admitted as
producer inputs. Domain-owned generated reports require their own provenance.

Build into a new directory under the consumer's `artifacts/`. A conflicting or
failed build does not replace the existing output, but it invalidates the prior
success record for that destination. Build and check a fresh destination to
recover; do not interpret surviving bytes as a currently verified build. A lock
blocks concurrent attempts for one destination. A lock left by interruption
requires investigation: confirm the writer is gone and preserve relevant evidence
before an operator removes it. The lock is not a distributed transaction and does
not protect against a hostile local writer. Preview serves a checked snapshot;
a source change requires a new build, check and preview restart. The builder
makes no persistent build-cache promise.

The unit-test command discovers `.test.ts` files recursively and requires their
compiled outputs. A missing compiled test fails the command; a fixture confirms
that a newly discovered failing test fails it. Browser specifications are run by
the separate Playwright command. Build before running the compiled unit tests.

## Observed local cost

On 27 December 2026, an isolated Linux ARM64 container with Node 24.21.0 built
a reduced Hub corpus pinned at `85651619bfb80388d0f3da94524d249fdbf56c93`:
27 Markdown pages and five raster assets, approximately 5.6 MiB of input. One
run took 1.014 s to build and 0.838 s to check. The largest child-process peak
RSS observed through both operations was 163,132 KiB; measured output occupied
approximately 11.5 MiB. These are single-run observations, not performance
budgets or guarantees. Two subsequent clean builds using the same Node version
and renderer had byte-identical output, including their receipts. A receipt made
under a different Node version differed by design. The reduced corpus excludes
the original site's inherited settings, hooks and other generated resources;
it does not establish full Hub publication parity.
