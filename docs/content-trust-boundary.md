# Documentation content and preview boundary

The native renderer treats authored Markdown as content, not executable framework
code. HTML is accepted only when its effective structure survives the allowlist;
unsafe links, active SVG, event handlers, resource hints and authored form controls
are refused. Diagram syntax and input sizes are bounded. Configuration that needs
an arbitrary hook is not executed by the native renderer. Excluded pages are not
published or included in the search index. These controls cover the admitted
input formats, not arbitrary plugins or domain-owned interactive reports.

A regular local preview starts only after the build is checked against its current
sources and renderer. It binds to loopback and serves only files from the verified
output inventory; each response checks the file bytes against the planned digest.
Files added or modified after startup are refused. The snapshot is not an automatic
rebuild: restart preview after building and checking changed sources. The check is
not a defense against an attacker who controls the local process or all source and
build files while verification is running.

The diagnostic preview is a separate, incomplete snapshot with a restrictive
content security policy. Neither preview is a production server or an isolation
boundary for hostile authors. A shared URL path does not isolate browser origin,
cookies or service workers. Authored external links and images can contact their
own destinations; do not use either preview for sensitive content or expose it to
untrusted authors or networks without independent security review and an isolation
design. The current controls and local browser tests do not constitute that review.

The unmerged Starlight adapter in PR #70 checks generated resources and binds
its receipt to input identities. The native path instead admits a narrower set
of authored HTML and resources, verifies its own complete output, and binds the
local preview to that output's digests. The Starlight checks and its experimental
diagram execution are not imported into the native renderer. Route and fragment
validation remain part of native site planning; this comparison does not imply
equivalent behavior or qualify the adapter for use.
