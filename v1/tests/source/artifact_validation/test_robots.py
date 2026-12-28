"""Keep noindex eligibility tied to complete directive tokens."""
from .support import ArtifactCase


class RobotsTests(ArtifactCase):
    def test_exact_case_insensitive_directives_exclude_only_sitemap_membership(self):
        for content in ('NoIndex, follow', 'follow NOINDEX', 'follow,\tnoindex\n'):
            with self.subTest(content=content):
                self.page('index.html', extra=f'<meta name="ROBOTS" content="{content}">')
                self.sitemap([])
                result, report = self.check()
                self.assertEqual(result.returncode, 0, report['errors'])
                self.assertTrue(report['routes'][0]['noindex'])
                self.assertEqual(report['search_entries'], 1)

    def test_unrelated_tokens_cannot_hide_a_canonical_route(self):
        for content in ('prefixnoindexsuffix', 'x-noindex', 'noindex-extra'):
            with self.subTest(content=content):
                self.page('index.html', extra=f'<meta name="robots" content="{content}">')
                result, report = self.check()
                self.assertEqual(result.returncode, 0, report['errors'])
                self.assertFalse(report['routes'][0]['noindex'])

    def test_valueless_attributes_keep_diagnostics_available_without_exclusion(self):
        for meta in ('<meta name="robots" content>', '<meta name content="noindex">'):
            with self.subTest(meta=meta):
                self.page('index.html', extra=meta)
                result, report = self.check()
                self.assertEqual(result.returncode, 0, report['errors'])
                self.assertFalse(report['routes'][0]['noindex'])
