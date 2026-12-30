from __future__ import annotations

import importlib.util
import base64
import copy
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import unittest
from unittest import mock

ROOT = Path(__file__).resolve().parents[4]
SECURITY = ROOT / "v1/shared/bijux-docs/security"
spec = importlib.util.spec_from_file_location("bijux_docs_publication", SECURITY / "publication.py")
assert spec and spec.loader
publication = importlib.util.module_from_spec(spec)
spec.loader.exec_module(publication)
identity = publication.identity_module()



from v1.tests.source.publication_qualification import test_publication_security as fixture_module

class QualifiedPublicationTests(unittest.TestCase):
    """Exercise receipt invariants using clean Git fixtures and an isolated test producer.

    This source fixture does not qualify the real renderer. Separate producer
    reconstruction tests cover actual executable/index and profile authority.
    """

    def setUp(self):
        fixture_module.PublicationSecurityTests.setUp(self)
        self.standard = self.root / "artifacts/accepted-standard"
        self.standard.mkdir()
        canonical = self.standard / "shared/bijux-docs/security"
        canonical.mkdir(parents=True)
        for name in ("publication.py", "build_identity.py", "policy.json", "csp.py", "redirects.py"):
            shutil.copy(SECURITY / name, canonical / name)
        (canonical / "producer_authority.py").write_text(
            "def verify_publication(root, site, shared, build, csp, checkpoint):\n"
            "    return {'scope': 'isolated-receipt-contract-test', 'verification_only': True}\n")
        for name in ("base.html", "palette.html"):
            destination = self.standard / "shared/bijux-docs/partials/javascripts" / name
            destination.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy(SECURITY.parent / "partials/javascripts" / name, destination)
        self.git(self.standard, "init", "-q")
        self.git(self.standard, "add", "shared")
        self.git(self.standard, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "fixture source")
        self.standard_sha = self.git(self.standard, "rev-parse", "HEAD").strip()
        self.git(self.standard, "remote", "add", "origin", "https://github.com/bijux/bijux-std.git")
        (self.standard / ".git/FETCH_HEAD").write_text(self.standard_sha + "\t\tfixture of https://github.com/bijux/bijux-std\n")
        shutil.copytree(self.standard / "shared/bijux-docs", self.root / ".bijux/shared/bijux-docs")
        (self.root / ".github/standards").mkdir(parents=True)
        (self.root / ".github/standards/bijux-std.sha").write_text(self.standard_sha + "\n")
        (self.root / ".gitignore").write_text("artifacts/\n")
        (self.root / "docs").mkdir()
        (self.root / "docs/index.md").write_text("# Fixture\n")
        self.config_file = self.root / "mkdocs.yml"
        self.config_file.write_text(f"site_name: Fixture\nsite_url: !ENV [SITE_URL, '{self.url}']\ntheme:\n  name: material\n  font: false\n")
        self.git(self.root, "init", "-q")
        self.git(self.root, "add", ".gitignore", ".github", ".bijux", "mkdocs.yml", "docs")
        self.git(self.root, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "fixture consumer")
        self.source_sha = self.git(self.root, "rev-parse", "HEAD").strip()
        actual_git = identity.git

        def fixture_fetch(root, *args):
            if args and args[0] == "fetch":
                self.assertEqual(Path(root), self.standard)
                self.assertEqual(args, ("fetch", "--quiet", "--depth", "1", "origin", self.standard_sha))
                return ""
            return actual_git(root, *args)

        with mock.patch.object(identity, "git", side_effect=fixture_fetch):
            self.source = identity.source_checkpoint(self.root, self.source_sha, "artifacts/accepted-standard", self.url,
                                                     "artifacts/docs/site", "make docs", "make gh-docs-verify")
        policy = "; ".join(["default-src 'self'", "base-uri 'self'", "object-src 'none'", "form-action 'self'",
                            "script-src 'self'", "script-src-attr 'none'", "style-src 'self' 'unsafe-inline'",
                            "font-src 'self'", "connect-src 'self'", "worker-src 'self' blob:",
                            "img-src 'self' data: https://img.shields.io https://raw.githubusercontent.com https://github.com/bijux/",
                            "media-src 'self'", "frame-src 'none'", "manifest-src 'self'"])
        (self.site / "index.html").write_text(self.html.replace("<head>", '<head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' + policy + '">'))
        _, bundle = publication.public_bundle_identity(self.site)
        common = {"schema": 1, "site_url": self.url, "site_dir": "artifacts/docs/site", "bundle_sha256": bundle}
        self.records = {
            "source": self.source,
            "build": common | {"state": "complete", "verification_only": False, "scope": "actual-mkdocs-renderer",
                                "config": {"path": "mkdocs.yml", "sha256": hashlib.sha256(self.config_file.read_bytes()).hexdigest()},
                                "resolved_config_sha256": "c" * 64,
                                "renderer_inputs": [{"path": "docs", "sha256": identity.tree_identity(self.root / "docs")}],
                                "processor_sha256": hashlib.sha256((SECURITY / "build_identity.py").read_bytes()).hexdigest(),
                                "source_checkpoint": self.source, "source_checkpoint_sha256": identity.json_digest(self.source),
                                "render_epoch": self.source['render_epoch'],
                                "renderer": {"python": "3.11.0", "implementation": "cpython", "plugins": {},
                                             "material_templates": [{"path": "partials/javascripts/fixture.html", "sha256": "f" * 64}],
                                             "packages": {name: "9.7.7" if name == "mkdocs-material" else "fixture" for name in
                                                          ("mkdocs", "mkdocs-material", "Jinja2", "PyYAML", "Markdown", "Pygments", "pymdown-extensions")}}},
            "verification": common | {"passed": True, "verification_only": False,
                                       "checks": [{"id": name, "passed": True, "errors": []} for name in
                                                  ("PUBLIC-ROUTES", "SEARCH-DELIVERY", "PRODUCTION-URLS")],
                                       "source_checks": {"before": True, "after": True, "mode": "exact_fetched",
                                                         "standard_sha": self.standard_sha, "origin": self.source["standard"]["origin"]},
                                       "scope": ["PUBLIC-ROUTES", "SEARCH-DELIVERY", "PRODUCTION-URLS"]},
            "csp": common | {"policy": "early-meta-hashes", "material": "9.7.7", "pages": 1, "script_hashes": [],
                             "redirects": {"schema": 1, "policy": "exact-declared-redirects", "site_url": self.url,
                                           "applied": True, "records": []},
                             "processor_sha256": hashlib.sha256((SECURITY / "csp.py").read_bytes()).hexdigest(),
                             "policy_inputs": {
                                 "canonical": [{"path": "partials/javascripts/" + name,
                                                "sha256": hashlib.sha256((canonical.parent / "partials/javascripts" / name).read_bytes()).hexdigest()}
                                               for name in ("base.html", "palette.html")],
                                 "material_templates": [{"path": "partials/javascripts/fixture.html", "sha256": "f" * 64}],
                                 "redirects": {"processor_sha256": hashlib.sha256((SECURITY / "redirects.py").read_bytes()).hexdigest(),
                                               "resolved_config_sha256": "c" * 64, "plugin": None, "redirect_map_sha256": None}}}}
        self.paths = {name: f"artifacts/website-security/{name}.json" for name in self.records}
        self.write_records()

    @staticmethod
    def git(root, *args):
        result = subprocess.run(["git", "-C", str(root), *args], text=True, capture_output=True)
        if result.returncode:
            raise AssertionError(result.stderr)
        return result.stdout

    def write_records(self):
        for name, value in self.records.items():
            path = self.root / self.paths[name]
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(json.dumps(value))

    def qualified(self):
        self.write_records()
        return publication.qualified_manifest(self.root, "artifacts/docs/site", self.url, self.source_sha,
                                              self.policy, self.paths["source"], self.paths["build"],
                                              self.paths["verification"], self.paths["csp"])

    def test_local_embedded_candidate_receipt_cannot_bypass_independent_producer(self):
        original_import = __import__
        def guarded_import(name, *args, **kwargs):
            if name == "mkdocs" or name.startswith("mkdocs."):
                raise AssertionError("Missing source-owned descriptor must fail before optional renderer import")
            return original_import(name, *args, **kwargs)
        cases = ({"verification_only":True,"applied":True},
                 {"descriptor_path":""},
                 {"descriptor_path":"../outside-owner.json"},
                 {"descriptor_path":str(self.root.parent/'outside-owner.json')},
                 {"descriptor_path":str(self.root/'missing-owner.json')})
        for retained in cases:
            with self.subTest(retained=retained):
                self.records["csp"]["embedded"] = retained
                with mock.patch("builtins.__import__", side_effect=guarded_import):
                    with self.assertRaisesRegex(publication.AdmissionError, "independently reconstructed producer capability admission"):
                        self.qualified()

    def test_scoped_receipts_bind_real_clean_source_and_exact_standard(self):
        manifest = self.qualified()
        self.assertEqual(manifest["schema"], 2)
        self.assertEqual(manifest["standard_sha"], self.standard_sha)
        self.assertEqual(manifest["repository_source_sha"], self.source_sha)
        publication.verify_manifest(self.root, manifest, self.policy)

    def redirect_fixture(self):
        spec = importlib.util.spec_from_file_location("bijux_redirect_fixture", SECURITY / "redirects.py")
        processor = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(processor)
        script = processor.SCRIPT.format(target=json.dumps(self.url, ensure_ascii=True))
        raw = processor.TEMPLATE.format(canonical=self.url, target=self.url, script=script)
        hashed = hashlib.sha256(script.encode()).digest()
        csp_hash = "'sha256-" + base64.b64encode(hashed).decode() + "'"
        policy = publication.DocumentPolicy()
        policy.feed((self.site / "index.html").read_text())
        effective = policy.csp[0].replace("script-src 'self'", "script-src 'self' " + csp_hash)
        (self.site / "old").mkdir()
        (self.site / "old/index.html").write_text(raw.replace('<meta charset="utf-8">', '<meta charset="utf-8">\n<meta http-equiv="Content-Security-Policy" content="' + effective + '">'))
        mapping = {"old.md": "index.md"}
        plugin = {"module": "mkdocs_redirects.plugin", "distributions": {"mkdocs-redirects": "1.2.3"},
                  "source": {"name": "plugin.py", "sha256": processor.PLUGIN_MODULE_SHA256},
                  "redirect_maps": mapping, "redirect_map_sha256": identity.json_digest(mapping), "use_directory_urls": True,
                  "routes": [{"source": "old.md", "path": "old/index.html", "declared_target": "index.md",
                              "destination": "index.html", "url": ""}]}
        self.records["build"]["renderer"]["plugins"]["redirects"] = plugin
        self.records["csp"]["policy_inputs"]["redirects"].update({
            "plugin": {"distribution": "mkdocs-redirects", "version": "1.2.3", "module": "mkdocs_redirects/plugin.py",
                       "module_sha256": processor.PLUGIN_MODULE_SHA256, "template_sha256": processor.PLUGIN_TEMPLATE_SHA256},
            "redirect_map_sha256": identity.json_digest(mapping)})
        self.records["csp"]["redirects"]["records"] = [{"path": "old/index.html", "source": "old.md", "declared_target": "index.md",
              "destination": "index.html", "target": self.url, "canonical": self.url,
              "input_sha256": "a" * 64, "normalized_sha256": hashlib.sha256(raw.encode()).hexdigest(),
              "script_sha256": hashed.hex(), "csp_hash": csp_hash}]
        self.records["csp"].update(pages=2, script_hashes=[csp_hash])
        _, bundle = publication.public_bundle_identity(self.site)
        for name in ("build", "verification", "csp"):
            self.records[name]["bundle_sha256"] = bundle
        return csp_hash

    def test_declared_redirect_receipt_binds_exact_page_and_actual_plugin(self):
        self.redirect_fixture()
        self.assertEqual(self.qualified()["schema"], 2)

    def test_redirect_forgery_cannot_launder_matching_bundle_receipts(self):
        self.redirect_fixture()
        baseline = copy.deepcopy(self.records)
        changes = [lambda: self.records["csp"]["policy_inputs"]["redirects"].update(processor_sha256="0" * 64),
                   lambda: self.records["csp"]["policy_inputs"]["redirects"].update(resolved_config_sha256="0" * 64),
                   lambda: self.records["build"]["renderer"]["plugins"]["redirects"]["source"].update(sha256="0" * 64),
                   lambda: self.records["csp"]["redirects"].update(records=[]),
                   lambda: self.records["csp"]["redirects"]["records"][0].update(target="https://foreign.example/"),
                   lambda: self.records["csp"]["redirects"]["records"][0].update(script_sha256="0" * 64),
                   lambda: self.records["csp"]["redirects"]["records"].append(copy.deepcopy(self.records["csp"]["redirects"]["records"][0]))]
        for change in changes:
            self.records = copy.deepcopy(baseline)
            change()
            with self.assertRaisesRegex(ValueError, "Redirect receipt"):
                self.qualified()

    def test_redirect_hash_is_not_global_script_permission(self):
        csp_hash = self.redirect_fixture()
        page = self.site / "index.html"
        page.write_text(page.read_text().replace("script-src 'self'", "script-src 'self' " + csp_hash))
        _, bundle = publication.public_bundle_identity(self.site)
        for name in ("build", "verification", "csp"):
            self.records[name]["bundle_sha256"] = bundle
        with self.assertRaisesRegex(ValueError, "another route"):
            self.qualified()

    def test_redirect_final_page_cannot_add_scripts_with_same_policy_receipt(self):
        self.redirect_fixture()
        page = self.site / "old/index.html"
        page.write_text(page.read_text().replace("</head>", '<script src="/unexpected.js"></script></head>'))
        _, bundle = publication.public_bundle_identity(self.site)
        for name in ("build", "verification", "csp"):
            self.records[name]["bundle_sha256"] = bundle
        with self.assertRaisesRegex(ValueError, "exact admitted template"):
            self.qualified()

    def test_dirty_tracked_or_untracked_source_cannot_be_laundered(self):
        for path in (self.config_file, self.root / "unreviewed.md"):
            original = path.read_bytes() if path.exists() else None
            path.write_text("unreviewed input")
            with self.assertRaisesRegex(ValueError, "source is dirty"):
                self.qualified()
            if original is None:
                path.unlink()
            else:
                path.write_bytes(original)

    def test_wrong_source_commit_rejected(self):
        self.records["source"]["repository_source"]["sha"] = "a" * 40
        with self.assertRaisesRegex(ValueError, "checkout HEAD differs"):
            self.qualified()

    def test_changed_accepted_checkout_rejected_even_when_consumer_clean(self):
        (self.standard / "shared/bijux-docs/security/policy.json").write_text("changed")
        with self.assertRaisesRegex(ValueError, "source is dirty"):
            self.qualified()

    def test_wrong_fetched_object_rejected(self):
        (self.standard / ".git/FETCH_HEAD").write_text(self.source_sha + "\t\twrong object\n")
        with self.assertRaises(ValueError):
            self.qualified()

    def test_ignored_standard_inputs_cannot_claim_accepted_git_identity(self):
        (self.standard / ".git/info/exclude").write_text("ignored.js\n")
        (self.standard / "shared/bijux-docs/security/ignored.js").write_text("unreviewed")
        with self.assertRaisesRegex(ValueError, "ignored or untracked shared inputs"):
            self.qualified()

    def test_stale_receipts_wrong_scope_and_candidate_flags_rejected(self):
        for name, field, value in (("build", "bundle_sha256", "d" * 64),
                                   ("verification", "verification_only", True),
                                   ("verification", "scope", ["PUBLIC-ROUTES"]),
                                   ("verification", "passed", False),
                                   ("csp", "pages", 0), ("csp", "site_url", "https://bijux.io/other/")):
            original = self.records[name][field]
            self.records[name][field] = value
            with self.subTest(name=name, field=field), self.assertRaises(ValueError):
                self.qualified()
            self.records[name][field] = original

    def test_guard_python_cannot_supply_missing_actual_renderer_identity(self):
        self.records["build"]["renderer"] = {"python": "guard-system-python", "packages": {}}
        with self.assertRaisesRegex(ValueError, "actual MkDocs renderer package identity missing"):
            self.qualified()

    def test_mechanical_checks_and_source_authority_cannot_be_replaced_by_pass_flag(self):
        self.records["verification"]["checks"] = []
        with self.assertRaisesRegex(ValueError, "missing mechanical checks"):
            self.qualified()

    def test_changed_installed_policy_templates_and_canonical_hashes_rejected(self):
        for category in ("canonical", "material_templates"):
            original = self.records["csp"]["policy_inputs"][category][0]["sha256"]
            self.records["csp"]["policy_inputs"][category][0]["sha256"] = "0" * 64
            with self.subTest(category=category), self.assertRaises(ValueError):
                self.qualified()
            self.records["csp"]["policy_inputs"][category][0]["sha256"] = original

    def test_broadened_or_late_csp_cannot_reuse_matching_policy_receipt(self):
        original = (self.site / "index.html").read_text()
        for content in (original.replace("script-src 'self'", "script-src 'self' 'unsafe-eval'"),
                        original.replace("default-src 'self'", "default-src *"),
                        original.replace("https://github.com/bijux/", "https://github.com"),
                        original.replace("https://github.com/bijux/", "https://github.com/another-owner/"),
                        original.replace("<head>", '<head><script src="assets/main.js"></script>'),
                        original.replace("<head>", '<head><base href="https://remote.example/">'),
                        original.replace("<head>", '<head><link rel="prefetch" href="https://remote.example/">')):
            (self.site / "index.html").write_text(content)
            _, digest = publication.public_bundle_identity(self.site)
            for name in ("build", "verification", "csp"):
                self.records[name]["bundle_sha256"] = digest
            with self.assertRaisesRegex(ValueError, "CSP receipt"):
                self.qualified()
        (self.site / "index.html").write_text(original)

    def test_missing_or_forged_source_clock_cannot_launder_matching_receipts(self):
        original = copy.deepcopy(self.source['render_epoch'])
        for replacement in (None, original | {'seconds': original['seconds'] + 86400},
                            original | {'source_sha': '0' * 40},
                            original | {'seconds': float(original['seconds'])}):
            with self.subTest(replacement=replacement):
                self.source['render_epoch'] = replacement
                self.records['build']['source_checkpoint_sha256'] = identity.json_digest(self.source)
                self.records['build']['render_epoch'] = replacement
                with self.assertRaisesRegex(ValueError, 'Render clock'):
                    self.qualified()
        self.source['render_epoch'] = original

    def test_build_clock_cannot_diverge_from_bound_source_clock(self):
        self.records['build']['render_epoch'] = self.source['render_epoch'] | {'seconds': self.source['render_epoch']['seconds'] + 1}
        with self.assertRaisesRegex(ValueError, 'Render clock'):
            self.qualified()




if __name__ == "__main__":
    unittest.main()
