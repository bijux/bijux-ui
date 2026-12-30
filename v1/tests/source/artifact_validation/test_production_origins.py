"""Qualify normalized production origins against the current UI policy."""
import importlib.util
from pathlib import Path
import unittest

SOURCE = Path(__file__).resolve().parents[4] / "v1/shared/bijux-docs/tooling/quality/validate_production_url.py"


class DocsPublicOriginTests(unittest.TestCase):
    def policy(self):
        spec = importlib.util.spec_from_file_location("owned_origin_policy", SOURCE)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        return module

    def test_unicode_public_hosts_preserve_public_origin_admission(self):
            policy = self.policy()
            for host in ("b\u00fccher.de", "caf\u00e9.example.com", "bijux\u3002io", "bijux\uff0eio"):
                with self.subTest(host=host):
                    self.assertFalse(policy.development_host(host))
                    self.assertEqual(policy.validate("https://" + host + "/docs/"), "https://" + host + "/docs/")

    def test_unicode_private_suffixes_and_compatibility_literals_are_private(self):
            policy = self.policy()
            for host in ("assets.private\u3002internal", "assets.private\uff0einternal", "assets.private\uff61internal",
                         "assets.local\u3002home.arpa", "\uff11\uff12\uff17.0.0.1", "\uff10x7f.0.0.1"):
                with self.subTest(host=host):
                    self.assertTrue(policy.development_host(host))

    def test_literal_ip_and_development_boundaries_survive_host_normalization(self):
            policy = self.policy()
            for host in ("localhost.", "127.1", "2130706433", "0177.0.0.1", "0x7f.0.0.1", "192.168.1.2",
                         "10.0.0.1", "169.254.1.2", "::1", "fc00::1", "fe80::1", "224.0.0.1"):
                with self.subTest(host=host):
                    self.assertTrue(policy.development_host(host))
            for host in ("bijux.io", "8.8.8.8", "2001:4860:4860::8888"):
                with self.subTest(host=host):
                    self.assertFalse(policy.development_host(host))

    def test_unsupported_idna_hosts_fail_closed(self):
            policy = self.policy()
            for host in ("\ud800.example.com", "a..example.com", "a" * 64 + ".example.com"):
                with self.subTest(host=host):
                    self.assertTrue(policy.development_host(host))
