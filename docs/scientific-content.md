# Scientific content and rendering

Scientific producers own their claims, evidence, interpretations, source rights
and approval. The UI renders admitted source and links to that evidence; a
successful render is not a scientific validation or a release decision. A
repository may organize an Evidence Book or Scientific Domains in its own
navigation without those sections becoming mandatory for other repositories.

## Selected Pollenomics checks

The unchanged [supplied predictive uncertainty page](https://github.com/bijux/bijux-pollenomics/blob/4e0e9ce28c65fd7169242ade96c87e12c2f0dc51/docs/public/pollenomics/interfaces/predictive-uncertainty.md)
was built and checked at root and nested paths. Its Python code block was
compared exactly with its source, and selected statements about paired inputs,
unresolved provenance and failed probability mass were checked in the output.
The source's table and technical notation remain producer-owned. A separate
nested example retained the original source filename and produced the expected
repository edit link; its example canonical host was local test configuration,
not a public deployment.

The unchanged [Neotoma taxonomy reference](https://github.com/bijux/bijux-pollenomics/blob/4e0e9ce28c65fd7169242ade96c87e12c2f0dc51/docs/public/pollenomics-data/sources/neotoma-taxonomy-reference.md)
also built at a nested path; its four external reference destinations were
compared with the source. Their preservation does not verify their contents or
availability.

One figure was selected from the [Nordic chronology playback page](https://github.com/bijux/bijux-pollenomics/blob/4e0e9ce28c65fd7169242ade96c87e12c2f0dc51/docs/public/nordic-atlas/chronology-playback/index.md).
An isolated, explicitly abridged sample retained the original figure markup,
caption, poster and video, with a link to the complete source. The video played
in Chromium, Firefox and WebKit; the caption, poster and direct download were
available. The selected source figure has no timed caption track, so no timed
captions are claimed. This playback check does not interpret the animation or
validate the underlying data.

The [LandClim peak-openness page](https://github.com/bijux/bijux-pollenomics/blob/4e0e9ce28c65fd7169242ade96c87e12c2f0dc51/docs/public/pollenomics/science/landclim-peak-openness/README.md)
uses an SVG figure and links to CSV and Python producer files. The selected
native site build refused the SVG input; it did not publish a figure or claim
that the remaining producer files were admitted. A broader LandClim source page
was also refused for unsupported diagram syntax. Keep those sources on their
existing producer-owned path until their complete inputs and rendering have been
qualified.

## Notation and limits

Passive HTML subscripts and superscripts are retained; active attributes remain
refused. Recognized `$...$`, `$$...$$`, `\(...\)` and `\[...\]` TeX delimiters
are diagnosed as unsupported in site content rather than silently presented as
typeset mathematics. Literal code and
escaped delimiters remain text. This is a bounded delimiter check, not a TeX
parser or a guarantee that all possible mathematical notation is recognized.
SVG figures, arbitrary executable includes and unqualified external producer
artifacts are not admitted by this path. These limits do not prevent producers
from linking to their authoritative material or using their existing renderer.
