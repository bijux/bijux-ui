# Scientific evidence and report boundaries

Scientific producers own their reports, data, rights, interpretation and
publication decisions. The UI can link to an authoritative producer page or
render separately admitted Markdown. A link is not a copy, permission to
redistribute, or proof that its target remains available. The default Markdown
renderer does not import or execute an arbitrary report's HTML, scripts or
interactive state. A host considering interactive reports needs an explicit
access decision, isolation design and review for that specific report.

## Selected producer example

The [Abborrtjärnen grouped conditional report](https://github.com/bijux/bijux-pollenomics/tree/4e0e9ce28c65fd7169242ade96c87e12c2f0dc51/reports/science/pollen-reconstruction/abborrtjarnen-age-ppe/grouped)
contains a manifest, CSV tables, JSON data and a separately produced HTML page.
The producer's [account](https://github.com/bijux/bijux-pollenomics/blob/4e0e9ce28c65fd7169242ade96c87e12c2f0dc51/reports/science/pollen-reconstruction/abborrtjarnen-age-ppe/README.md)
describes the conditioning event and source rights. Its count profiles have
different source-rights constraints; a repository copy or a matching digest
does not determine redistribution rights. The intended reader must retain the
producer's denominators, refusals and limitations. The UI does not decide the
scientific meaning or whether any derivative may be published.

In an isolated local comparison, the producer manifest's identities matched the
selected `components.csv`, `contrasts.csv`, `report.json` and
`source-result.json` bytes at the recorded repository revision. The HTML was
not embedded or executed. The check refused a missing file, a mismatched
identity, an unadmitted file and HTML even when named in an allowlist. Those
results establish local byte correspondence only; they do not authenticate the
manifest, authorize access or establish that the producer's calculation is
correct.

A separate nested-path UI example built and checked a link to the pinned
producer report. It did not fetch the link or incorporate the report into its
site output. Neither local experiment was published.

`verifyEvidenceArtifact` is an opt-in local Node helper. Its caller supplies an
explicit admitted relative path and expected digest; it accepts bounded CSV or
JSON, refuses path traversal and symlinks, and returns metadata rather than
rendering the file. The caller must obtain a trustworthy source identity and
make access and rights decisions separately. The helper is not an access-control
system, a network fetcher or a defense against a hostile concurrent filesystem
writer. It does not alter normal site builds or make an artifact publishable.
