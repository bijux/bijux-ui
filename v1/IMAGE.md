# MkDocs image candidate

The [distribution contract](distribution/README.md) defines the manual producer,
runtime profile, immutable identities, advisory holds and reviewed recovery.

The `v1/Dockerfile` builds a local MkDocs candidate with the v1 shared
source and the checked-in hashed Python requirements. It is separate from the
Node image in `v2/Dockerfile`; choosing one does not silently select the other.
The default process runs as UID and GID 65532 and invokes `python -m mkdocs`.
The image contains the v1 source at `/opt/bijux-ui/mkdocs` but does not project
it automatically into a consumer or change an existing Std pin.

A local candidate can be built and checked with:

```sh
docker build --platform linux/arm64 -t bijux-ui-mkdocs:local v1
python3 v1/tooling/verify_image.py bijux-ui-mkdocs:local
```

## Bundled-shell build interface

The image also provides an explicit `bijux-ui/mkdocs-image` schema 1 build
interface. It keeps the existing MkDocs entrypoint for compatibility; select
the bundled shell with the following command. Mount authored input read-only
and provide separate empty output and writable scratch directories, all
writable mounts owned for UID/GID 65532. Use an externally verified immutable
image digest for a release consumer.

```sh
docker run --rm --network none --read-only \
  --tmpfs /tmp:rw,noexec,nosuid,nodev \
  -v "$PWD/input:/workspace:ro" -v "$PWD/output:/output" \
  -v "$PWD/scratch:/scratch" --entrypoint python IMAGE_BY_DIGEST \
  /opt/bijux-ui/build_consumer.py --input /workspace \
  --output /output/site --scratch /scratch > output/receipt.json
```

The input is a physical project directory with `mkdocs.yml` (or an explicit
relative `--config`), its inherited configuration, content and declared local
dependencies. Top-level `.git`, `artifacts`, `node_modules` and `__pycache__`
are excluded. Relative links to physical files or directories within the
inventoried input are supported when their relative target uses parent segments
only before descending into directories. Links to excluded paths, outside paths,
broken targets, other links, and directories containing links are refused. Link text
is bound into the input receipt with a domain-separated SHA-256 digest, and
target files are inventoried separately. The complete input inventory is copied
into newly allocated per-build scratch; the consumer
tree and any Std source pin remain unchanged. The output must be absent or
empty. A failed build is not a transactional replacement of an existing site.
When the input contains a physical `.git` directory, the build also copies its
reachable history into scratch for revision-date plugins. Use a full checkout
when complete page history matters; a shallow checkout supplies only its
available history. Linked worktrees with a `.git` file are not supported as
container inputs; provide a physical checkout instead. Inputs without Git
history remain supported.

The interface supports Material with the bundled UI partials, local styles,
scripts, diagram vendor and generated Material runtime. It checks that the
runtime matches the installed admitted Material bytes. Bundled asset collisions
refuse. Authored extra CSS and scripts remain after required UI assets. The
only supported authored template override is `partials/site-head.html` under
the configuration's `theme.custom_dir`. Existing consumer copies of bundled
templates are also accepted when their bytes match the image; changed or
unknown templates are refused.
An existing Plausible integration template is ignored when no analytics is
configured; an enabled, unbundled integration still refuses the build.
Remote font loading is disabled. Authored configuration and hooks
remain trusted executable inputs; this interface does not sandbox them.

Standard output is a JSON receipt with complete input, bundle and output
SHA-256 maps, interface version and hash, source revision supplied at image
build, notices, observed runtime, platform and packages. Git-backed receipts
also bind the input HEAD, reachable history and shallow state. The check detects
changes in this history as well as file changes. Pair the receipt with external
immutable-image inspection and release provenance; the receipt cannot establish
those facts itself. A local build without `VCS_REF` reports an unavailable
source revision. `--check /output/receipt.json`, with the same input/output/
scratch arguments, checks byte equality without rendering and refuses stale
input, a changed bundle/interface/source or output drift. It does not attest
authorship or continuing advisory status.

`python3 v1/tooling/verify_image.py IMAGE --bundled` exercises the image interface
at root and nested canonical URLs with a permitted template override, authored
CSS and diagram source. It verifies the UI shell and asset inventory, accepts
the fresh receipt and rejects changed input. These checks do not establish
browser diagram execution or consumer compatibility beyond the represented
inputs. The MkDocs-owned CI group builds and checks this distributable; a v2
change does not run that group.

The verifier creates isolated examples under `artifacts/`, builds at root and
nested canonical URLs with read-only inputs, a read-only container filesystem
and no container network, and records logs. The output mount must be writable
by the image's non-root user. MkDocs configuration can execute authored hooks;
the image and these checks do not make untrusted configurations safe.

## Local observations and limits

On 27 December 2026, local Linux ARM64 and emulated Linux AMD64 images built
from this candidate and passed the two offline examples. An isolated copy of
the pinned Hub source was projected from v1 in local-verification mode and
built with its actual MkDocs configuration in the ARM64 image; the output
contained 136 files. The local output included the source's CNAME and was not
published. A separate reduced Hub sample and selected Canon pages also built
without network access. `pip check` reported no broken requirements in the
ARM64 image. The bundled v1 shared source matched the local source tree.

These are development observations, not a release or producer admission. The
images used Python 3.11.18; the recorded reviewed publication profile specifies
Python 3.11.17 on Linux x86_64 with additional physical-runtime and wheel
admission requirements. An emulated AMD64 smoke test is not the reviewed
production profile. Local image IDs are not published GHCR digests, provenance
attestations or an anonymous-pull check. The candidate has not established
continuing advisory coverage, a prior published artifact for recovery, or
independent v1 and v2 promotion and revocation procedures.

Do not substitute this candidate for an active consumer's Std source. A release
requires explicit authorization and qualification of its exact source, image,
platform, dependencies, provenance, access and recovery. Keep the existing
consumer pin and restoration path until a separately approved migration.

## Candidate runtime identity

`distribution/runtime-profile.json` describes the independent limited UI
candidate: CPython 3.11.18, Material 9.7.7, the complete 36-package hashed
runtime lock, and the three package tools inherited from the immutable Python
base image. The publication platform is Linux AMD64. Local ARM64 observations
remain separate. Binary-only installation refuses an unexpected source build.

The release tooling compares actual packages, interpreter version/platform,
source labels, interface bytes, notices and all 158 bundled source files with
this checked-in profile. It observes and retains the actual Python executable
fingerprint. That observation does not substitute for the independently reviewed
historical Std interpreter/native profile. These checks do not establish that
the package tools or operating-system packages have no vulnerabilities; advisory
scopes and freshness must qualify separately before promotion.
