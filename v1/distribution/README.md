# MkDocs image distribution

The public image-side interface is `bijux-ui/mkdocs-image`, schema 1. Its
namespace is `ghcr.io/bijux/bijux-ui`, with `mkdocs-staging-RUN-ATTEMPT` and
`mkdocs-0.0.0-candidate.SOURCE` tags. Consumers select the immutable digest and
retain authored configuration without materializing an editable renderer tree.
These identities select the MkDocs line; Node candidates are a separate line.

`runtime-profile.json` schema 2 defines CPython 3.11.18, Material 9.7.7, the complete
hashed application lock, separately hashed packaging tools, immutable base image
and Linux AMD64. Pip 26.3, Setuptools 84.1.0 and Wheel 0.47.0 replace inherited
installer versions; all 39 installed distributions remain explicit, and the
separate `pip check` control is retained. The shared historical application
and wheel-builder locks are unchanged.
This limited candidate does not claim parity with the historical Python 3.11.17
production profile. The current published-platform contract is Linux AMD64 only. Local observations
retain their source and emulation/native-host distinction; historical ARM
observations from the original profile do not qualify this profile or a published
ARM image.
The actual package closure, Python identity, notices, bundle and interface must
match the source-owned profile before consumer execution.

`git-package.json` pins the Debian Git archive URL, version and SHA-256, as
well as the installed executable SHA-256. The image build verifies the archive
before installation and the executable afterward; runtime qualification checks
the installed version and bytes against the same reviewed record. Other Debian
dependencies are resolved from the package index and are inventoried in the
SBOM; this record alone does not establish a bit-identical rebuild.

`packaging-payloads.json` records complete library-root fingerprints from the
exact hashed wheels, including embedded vendor code and the retired
`pkg_resources` root. The runtime verifier hashes actual regular files rather
than trusting version metadata or RECORD membership alone. Unknown, changed,
missing or linked library bytes refuse qualification. Inspect a selected wheel
with `v1.tooling.distribution.packaging_payloads.archive` and retain its observation
for source review; observations cannot approve their own hashes or policy.
The recorded Pip vendor inventory still names its Setuptools-derived component;
this refresh makes no blanket advisory exemption or vulnerability-absence claim.

The `ensurepip` bootstrap module and its older bundled installer wheels are
excluded from the effective runtime filesystem. The pinned base retains its own
immutable layers and separate advisory assessment. This is a fixed renderer runtime, not an environment-bootstrap image;
general `venv`/`ensurepip` package installation is outside the supported interface.
Historical schema-1 runtime expectations remain confined to the original reviewed
profile hash and retain their original checks. They do not inherit schema-2
payload claims. Existing immutable candidates and their frozen verifiers are
preserved; a source/profile change never rewrites an earlier digest or Std pin.

## Consumer invocation

Select a reviewed digest from `releases.json`. Create separate writable output
and scratch directories accessible to UID/GID 65532; keep authored inputs read
only. `IMAGE` is the reviewed `ghcr.io/bijux/bijux-ui@sha256:...` identity.

```sh
docker run --rm --network none --read-only \
  --tmpfs /tmp:rw,noexec,nosuid,nodev \
  -v "$PWD/content:/workspace:ro" \
  -v "$PWD/artifacts/output:/output" \
  -v "$PWD/artifacts/scratch:/scratch" \
  --entrypoint python "$IMAGE" /opt/bijux-ui/build_consumer.py \
  --input /workspace --output /output/site --scratch /scratch \
  --config mkdocs.yml > artifacts/build-receipt.json
```

The image owns the per-build overlay, Material assets and shell. Output must be
absent or empty; existing sites are not replaced transactionally. Only
`partials/site-head.html` is an admitted authored template override; CSS and
script extensions remain supported. Existing copies of bundled templates are
accepted only when byte-identical; changed or unknown templates are refused.
Configuration and hooks are trusted executable input, not a sandbox.
The legacy `python -m mkdocs` entrypoint remains available separately.

Copy the JSON receipt into the mounted output directory, then repeat with
`--check /output/receipt.json` and the same `--config`. The check binds the selected
configuration, complete authored input, bundled assets, runtime and output bytes.
A byte check is not release approval. Diagram source checks do not establish
browser execution or an SVG result.

## Candidate production

`mkdocs-candidate.yml` is manual and admits only the current official main, its
completed current-main MkDocs gate, fixed numeric repository/owner identities
and the named operator. It does not publish on PRs or activate a product site.

- `build` has contents/actions read access. It tests the physical image through
  its public interface, checks runtime/bundle equality, and retains original
  advisory evidence and image hashes.
- `stage` has package/attestation write and OIDC permissions. It checks out the
  source-bound admission code and executes no image code. It verifies the archive, inspected image ID,
  source and profile before pushing the run/attempt tag and producing provenance
  plus the original SPDX document.
- `verify` has read access. It binds the image to source/main/producer/run/attempt,
  denies self-hosted signer runners, requires all independently observed Python
  packages in the signed SPDX, performs an explicitly credential-free public
  pull, and builds/checks isolated root and nested consumers using that image ID.
- `promote` has package write access. It executes trusted transport/admission
  code, never the image. It requires original hashed receipts, fresh provenance
  and main/gate readback, complete eligible advisories and a distinct verified
  recovery image from the reviewed inventory, or the verified pinned source
  fallback for the first release. It preserves the single manifest and refuses
  a conflicting tag.

Default `stage` permits a limited inspection candidate with an explicitly held
advisory disposition. It creates no final candidate tag or production claim.
For a first release, the reviewed `first-release-source.json` pins an earlier UI
source. A read-only job verifies that retained source and its installed wheel,
then builds and checks both root and nested consumers before producing the
source-recovery receipt. Promotion accepts that receipt only while the reviewed
inventory and its history contain no prior release and the first-release marker
is absent. The fallback also builds and checks the same GNSS revision used for
source and image parity. For later releases, use a distinct reviewed recovery
image. A held report does not approve an image for support or promotion.

After successful first promotion, the support job records the exact image,
producer attempt, GNSS manifest, fallback and support window. It attests that
record and publishes it as `support.json` in the `mkdocs-v1` GitHub release.
Readers verify the record's signature, producer, source tag and file digest
before adding its image to the recovery and continuing-advisory inventories.
An incomplete matching draft can resume without replacing existing assets.

## Continuing advisory evidence

`mkdocs-advisories.yml` runs daily and manually, independently of PR activity.
It has contents read access and no package, attestation, OIDC or source write
permission. It collects Python runtime/image, Python base image, complete reader
and diagram npm locks including development tools, pinned Actions, and every
retained release. Current-main and older release source identities stay distinct.
Lock audits force production, development, optional, peer and complete workspace
inclusion against the public npm registry. Ambient npm/node filters and user/global
configuration are excluded; project `.npmrc` and alternate shrinkwrap locks refuse
complete-coverage admission.

Grype 0.124.0 is bound to an immutable publisher release, published checksums,
installer source and reviewed executable hashes. The pinned download action does
not execute its cached result; the verifier checks and copies the binary before
its first invocation. No independent vendor-signature claim is made. Original
reports, warnings, exit status, database identity and clock are retained. Built-in
matcher rules remain visible; ignored matches hold the result. MkDocs coverage
does not substitute for Node workspace or packed-consumer audits.

Promotion requires every scope and retained release to be eligible, with a
verified database built within 24 hours and a report no older than 24 hours.
Missing, stale, filtered, malformed or unavailable evidence fails closed.
Unresolved High/Critical/Unknown findings and warnings hold promotion, without
automatic exceptions. A vendor/platform disposition requires an explicit reviewed
policy contribution. A successful snapshot promises no continuing absence of
vulnerabilities. Scheduled findings fail the job after retaining the evidence.

## Retention, revocation and recovery

Verification, SBOM, advisory and promotion artifacts are retained for 90 days;
transport-only image archives expire after one day. Retain the source commit,
immutable public image and original attestations for every supported release
independently of transient Actions artifacts. Account for all consumers and a
verified recovery survivor before removing a referenced release or source.
No automatic registry deletion is configured.

`revocations.json` denies an exact image or source with a reason and real review
link. Candidates cannot supply their own trust policy. Revocation is a reviewed
denial, not deletion or an unreviewed consumer pin rewrite.

Recovery selects only a complete reviewed `releases.json` row. It re-verifies
previous source/workflow/attempt attestations, anonymous access, runtime/bundle
equality and the public offline consumer controls. A scoped consumer recovery
keeps its input/configuration, builds the earlier image into separate output,
checks both receipts and explicitly changes only its owned image selection.
It never switches renderer lines. Until actual published earlier-artifact
recovery and independent consumer qualification are retained, this capability
is source-defined rather than operationally qualified.
