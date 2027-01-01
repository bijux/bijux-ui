"""Qualify the public site bundle against unexpected and modified outputs."""
from __future__ import annotations

import importlib.util
from pathlib import Path
import shutil
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[4]
SECURITY = ROOT / "v1/shared/bijux-docs/security"
spec = importlib.util.spec_from_file_location("bijux_docs_publication", SECURITY / "publication.py")
assert spec and spec.loader
publication = importlib.util.module_from_spec(spec)
spec.loader.exec_module(publication)


class PublicationSecurityTests(unittest.TestCase):
    def setUp(self):
        parent = ROOT / "artifacts/website-security/tests"
        parent.mkdir(parents=True, exist_ok=True)
        self.scratch = tempfile.TemporaryDirectory(dir=parent)
        self.addCleanup(self.scratch.cleanup)
        self.root = Path(self.scratch.name)
        self.site = self.root / "artifacts/docs/site"
        self.site.mkdir(parents=True)
        self.url = "https://bijux.io/bijux-core/"
        self.html = f'<html><head><title>Core</title><link rel="canonical" href="{self.url}"></head><body><a href="guide/">Guide</a></body></html>'
        (self.site / "index.html").write_text(self.html)
        self.policy = publication.load_policy()
        self.config = dict(repository="bijux/bijux-core", event="workflow_dispatch", ref="refs/heads/main",
                           default_branch="main", site_url=self.url, site_dir="artifacts/docs/site",
                           verify_command="make gh-docs-verify", repo_root=self.root)

    def manifest(self):
        return publication.bundle_manifest(self.root, "artifacts/docs/site", self.url, "a" * 40, self.policy)

    def test_default_branch_and_version_tags_admitted(self):
        publication.validate_config(**self.config)
        for ref in ("refs/tags/v1.2.3", "refs/tags/v1.2.3-rc.1"):
            publication.validate_config(**(self.config | {"event": "push", "ref": ref}))

    def test_untrusted_events_and_reusable_feature_refs_rejected(self):
        for event in ("pull_request", "pull_request_target", "workflow_run"):
            with self.subTest(event=event), self.assertRaises(publication.AdmissionError):
                publication.validate_config(**(self.config | {"event": event}))
        for ref in ("refs/heads/feature", "refs/tags/vanything", "refs/tags/latest"):
            with self.subTest(ref=ref), self.assertRaises(publication.AdmissionError):
                publication.validate_config(**(self.config | {"event": "workflow_call", "ref": ref}))

    def test_foreign_loopback_and_newline_site_identity_rejected(self):
        for url in ("http://127.0.0.1:8000/", "https://foreign.example/", self.url + "\nsite_available=true", "https://bijux.io/bijux-other/", self.url + "?q=private"):
            with self.subTest(url=url), self.assertRaises(publication.AdmissionError):
                publication.validate_config(**(self.config | {"site_url": url}))

    def test_empty_and_multiline_verifier_rejected(self):
        for command in ("", "  ", "make verify\nother=value"):
            with self.subTest(command=command), self.assertRaises(publication.AdmissionError):
                publication.validate_config(**(self.config | {"verify_command": command}))

    def test_traversal_shell_and_foreign_output_paths_rejected(self):
        for path in ("docs/site", "/tmp/site", "artifacts/../private", "artifacts/site;echo", "artifacts/site\nextra=true"):
            with self.subTest(path=path), self.assertRaises(publication.AdmissionError):
                publication.site_directory(self.root, path)

    def test_symlink_root_and_nested_file_rejected(self):
        (self.root / "artifacts/linked").symlink_to(self.site, target_is_directory=True)
        with self.assertRaises(publication.AdmissionError):
            publication.site_directory(self.root, "artifacts/linked")
        (self.site / "leak.txt").symlink_to(self.root / "private.txt")
        with self.assertRaisesRegex(publication.AdmissionError, "symlink"):
            self.manifest()

    def test_missing_exact_output_does_not_admit_stale_candidate(self):
        stale = self.root / "artifacts/root/docs/site"
        stale.mkdir(parents=True)
        (stale / "index.html").write_text(self.html)
        shutil.rmtree(self.site)
        with self.assertRaises(publication.AdmissionError):
            self.manifest()

    def test_private_configs_maps_and_executables_rejected(self):
        self.manifest()
        for name in (".env", "mkdocs.yml", "private.map", "shell.sh"):
            path = self.site / name
            path.write_text("private output")
            with self.subTest(name=name), self.assertRaises(publication.AdmissionError):
                self.manifest()
            path.unlink()

    def test_owned_map_exception_cannot_admit_private_dotfile(self):
        self.policy["public_exceptions"] = [{"pattern": "public.map", "purpose": "Public runtime source debugging"}]
        (self.site / "public.map").write_text('{}')
        self.manifest()
        self.policy["public_exceptions"].append({"pattern": ".env", "purpose": "fixture"})
        (self.site / ".env").write_text("PRIVATE=value")
        with self.assertRaises(publication.AdmissionError):
            self.manifest()

    def test_private_marker_error_never_prints_private_value(self):
        for content in ("ghp_" + "A" * 36, "-----BEGIN PRIVATE KEY-----"):
            (self.site / "config.json").write_text(content)
            with self.assertRaises(publication.AdmissionError) as caught:
                self.manifest()
            self.assertNotIn(content, str(caught.exception))
            self.assertIn("private-material", str(caught.exception))

    def test_executable_attributes_and_wrong_canonical_rejected(self):
        for change in (self.html.replace(self.url, "http://127.0.0.1:8000/"),
                       self.html.replace('href="guide/"', 'href="java&#x73;cript:alert(1)"'),
                       self.html.replace('href="guide/"', 'href="java%73cript:alert(1)"'),
                       self.html.replace('<body>', '<body onclick="alert(1)">'),
                       self.html.replace('<body>', '<body><script src="http://example.invalid/unsafe.js"></script>')):
            (self.site / "index.html").write_text(change)
            with self.subTest(html=change), self.assertRaises(publication.AdmissionError):
                self.manifest()

    def test_escaped_code_example_remains_readable(self):
        (self.site / "index.html").write_text(self.html.replace("</body>", '<code>&lt;a onclick="example"&gt;</code></body>'))
        self.manifest()

    def test_changed_added_and_removed_upload_bytes_rejected(self):
        previous = self.manifest()
        (self.site / "extra.txt").write_text("new")
        with self.assertRaisesRegex(publication.AdmissionError, "changed after qualification"):
            publication.verify_manifest(self.root, previous, self.policy)
        (self.site / "extra.txt").unlink()
        publication.verify_manifest(self.root, previous, self.policy)
        (self.site / "index.html").write_text(self.html.replace("Guide", "Changed"))
        with self.assertRaises(publication.AdmissionError):
            publication.verify_manifest(self.root, previous, self.policy)

    def test_previous_byte_restore_qualifies_recovery_identity(self):
        previous = self.manifest()
        (self.site / "index.html").write_text(self.html.replace("Core", "Broken"))
        with self.assertRaises(publication.AdmissionError):
            publication.verify_manifest(self.root, previous, self.policy)
        (self.site / "index.html").write_text(self.html)
        self.assertEqual(publication.verify_manifest(self.root, previous, self.policy), previous)

    def test_policy_change_invalidates_previous_admission(self):
        previous = self.manifest()
        self.policy["maximum_files"] += 1
        with self.assertRaises(publication.AdmissionError):
            publication.verify_manifest(self.root, previous, self.policy)

    def test_size_and_file_budgets_reject_candidate(self):
        self.policy["maximum_bytes"] = 1
        with self.assertRaisesRegex(publication.AdmissionError, "size budget"):
            self.manifest()
        self.policy["maximum_bytes"] = 100000
        self.policy["maximum_files"] = 0
        with self.assertRaisesRegex(publication.AdmissionError, "file budget"):
            self.manifest()

    def test_scientific_svg_remains_a_passive_public_figure(self):
        figure = b'''<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">
<metadata><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:cc="http://creativecommons.org/ns#">
<cc:Work rdf:about=""><dc:type rdf:resource="http://purl.org/dc/dcmitype/StillImage"/>
<dc:date>2026-10-08T12:00:00</dc:date><dc:format>image/svg+xml</dc:format>
<dc:creator><cc:Agent><dc:title>Matplotlib and scientific figure author</dc:title></cc:Agent></dc:creator>
<dc:subject><rdf:Bag><rdf:li>Scientific provenance</rdf:li></rdf:Bag></dc:subject>
<cc:license rdf:resource="https://creativecommons.org/licenses/by/4.0/"/></cc:Work>
<cc:License rdf:about="https://creativecommons.org/licenses/by/4.0/"><cc:requires rdf:resource="http://creativecommons.org/ns#Attribution"/></cc:License>
</rdf:RDF></metadata>
<defs><path id="glyph" d="M0 0L2 2"/><clipPath id="clip"><rect width="2" height="2"/></clipPath></defs>
<style>* {stroke-linecap: butt} .plot {clip-path:url(#clip)}</style>
<g class="plot"><use xlink:href="#glyph"/><image href="data:image/png;base64,iVBORw0KGgo="/></g>
<a href="https://bijux.io/guide/"><text>Figure reference</text></a></svg>'''
        (self.site / "figure.svg").write_bytes(figure)
        self.assertIn("figure.svg", [item["path"] for item in self.manifest()["files"]])

    def test_scientific_metadata_cannot_admit_active_or_unscoped_foreign_content(self):
        contents = (
            '<metadata><script xmlns="http://purl.org/dc/elements/1.1/">attack</script></metadata>',
            '<metadata><title xmlns="http://purl.org/dc/elements/1.1/" onload="attack()">author</title></metadata>',
            '<metadata><title xmlns="http://purl.org/dc/elements/1.1/" href="https://remote.example/pixel">author</title></metadata>',
            '<metadata><image href="https://remote.example/pixel"/></metadata>',
            '<metadata><title xmlns="http://purl.org/dc/elements/1.1/" style="fill:url(https://remote.example/pixel)">author</title></metadata>',
            '<title xmlns="http://purl.org/dc/elements/1.1/">outside metadata</title>',
            '<metadata><unknown xmlns="http://www.inkscape.org/namespaces/inkscape"/></metadata>',
        )
        for content in contents:
            with self.subTest(content=content), self.assertRaises(publication.AdmissionError):
                publication.static_svg(('<svg xmlns="http://www.w3.org/2000/svg">'+content+'</svg>').encode(), 10000)
        publication.static_svg(b'<svg xmlns="http://www.w3.org/2000/svg"><metadata><clipboard xmlns="http://www.inkscape.org/namespaces/inkscape" min="0,0" max="10,10"/></metadata></svg>', 10000)

    def test_active_and_external_svg_document_content_rejected(self):
        fragments = (
            '<script>alert(1)</script>', '<foreignObject><div>HTML</div></foreignObject>',
            '<form xmlns="http://www.w3.org/1999/xhtml" action="https://remote.example/">content</form>',
            '<rect onload="alert(1)"/>', '<a href="javascript:alert(1)">click</a>',
            '<set attributeName="href" to="javascript:alert(1)"/>',
            '<image href="https://remote.example/pixel"/>', '<use href="//remote.example/vector.svg#x"/>',
            '<image href="\\\\remote.example/pixel"/>',
            '<g xml:base="https://remote.example/"><image href="pixel"/></g>',
            '<style>@import "https://remote.example/style";</style>',
            '<rect style="fill:u\\72l(https://remote.example/pixel)"/>',
            '<style>.x {fill: url(https://remote.example/pixel)}</style>',
            '<image href="data:image/svg+xml;base64,PHN2Zy8+"/>',
            '<image href="data:image/png;base64,PHN2Zy8+"/>',
        )
        for fragment in fragments:
            (self.site / "figure.svg").write_text(f'<svg xmlns="http://www.w3.org/2000/svg">{fragment}</svg>')
            with self.subTest(fragment=fragment), self.assertRaisesRegex(publication.AdmissionError, "unadmitted-svg-content"):
                self.manifest()

    def test_svg_parser_declarations_and_asset_budget_fail_closed(self):
        values = (b'<?xml-stylesheet href="https://remote.example/x"?><svg/>',
                  b'<!DOCTYPE svg [<!ENTITY content "injected">]><svg>&content;</svg>',
                  '<!DOCTYPE svg [<!ENTITY content "injected">]><svg>&content;</svg>'.encode("utf-16"),
                  b'<svg><path></svg>', b'<html/>')
        for content in values:
            (self.site / "figure.svg").write_bytes(content)
            with self.subTest(content=content), self.assertRaisesRegex(publication.AdmissionError, "unadmitted-svg-content"):
                self.manifest()
        (self.site / "figure.svg").write_bytes(b'<svg/>')
        self.policy["maximum_svg_bytes"] = 1
        with self.assertRaisesRegex(publication.AdmissionError, "unadmitted-svg-content"):
            self.manifest()
