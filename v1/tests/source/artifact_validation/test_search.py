"""Keep search shape, ownership and coverage diagnostics independent."""
import json
from .support import ArtifactCase


class SearchTests(ArtifactCase):
    def test_bad_configuration_does_not_hide_other_document_diagnostics(self):
        for config in ('null', '[]', '"text"', '1', 'true', '{'):
            with self.subTest(config=config):
                self.page('bad/index.html', config=config)
                self.page('missing/index.html', config=json.dumps({'search': self.site_url+'assets/missing.js'}))
                self.sitemap([self.site_url, self.site_url+'bad/', self.site_url+'missing/'])
                result, report = self.check()
                self.assertNotEqual(result.returncode, 0)
                self.assertTrue(any('bad/index.html' in error and 'configuration' in error for error in report['errors']))
                self.assertTrue(any('missing/index.html' in error and 'worker' in error for error in report['errors']))
                self.assertFalse(next(check for check in report['checks'] if check['id'] == 'SEARCH-DELIVERY')['passed'])

    def test_partial_corpus_counts_only_qualified_rows_and_reports_coverage(self):
        self.search([{'location': '', 'title': 'Home', 'text': 'Visible'},
                     {'location': '#missing', 'title': 'Missing', 'text': 'Missing anchor'},
                     None, {'location': '#heading', 'title': 'Heading', 'text': 'Visible'}])
        result, report = self.check()
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(report['search_entries'], 2)
        self.assertTrue(any('2 of 4' in error and 'coverage' in error for error in report['errors']))
        self.assertTrue(any('Search entry 1' in error for error in report['errors']))
        self.assertTrue(any('Search entry 2' in error for error in report['errors']))

    def test_bad_destination_does_not_suppress_later_rows_or_workers(self):
        self.search([{'location': '%2e%2e/%2e%2e/escape', 'title': 'Escape', 'text': 'Invalid'},
                     {'location': '#missing', 'title': 'Missing', 'text': 'Invalid'}])
        self.page('bad/index.html', config=json.dumps({'search': 'https://docs.example.org:bad/product/assets/worker.js'}))
        self.sitemap([self.site_url, self.site_url+'bad/'])
        result, report = self.check()
        self.assertNotEqual(result.returncode, 0)
        for marker in ('Search entry 0', 'Search entry 1', 'bad/index.html'):
            self.assertTrue(any(marker in error for error in report['errors']), report['errors'])
        self.assertEqual(report['search_entries'], 0)

    def test_missing_index_keeps_configuration_diagnostics_and_zero_coverage(self):
        (self.site/'search/search_index.json').unlink()
        self.page('index.html', config='null')
        result, report = self.check()
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(report['search_entries'], 0)
        self.assertTrue(any('Search index' in error for error in report['errors']))
        self.assertTrue(any('index.html' in error and 'configuration' in error for error in report['errors']))
