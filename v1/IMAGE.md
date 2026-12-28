# MkDocs image candidate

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
