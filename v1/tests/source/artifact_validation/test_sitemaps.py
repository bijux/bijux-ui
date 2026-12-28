"""Bind canonical membership to actual sitemap structure."""
import gzip
import hashlib
import json
from pathlib import Path
import shutil
from .support import ArtifactCase, NS


class SitemapTests(ArtifactCase):
    def test_actual_generated_sitemap_and_compressed_bytes_pass_the_public_checker(self):
        fixture = Path(__file__).with_name('fixtures')/'mkdocs-sitemap'
        provenance = json.loads((fixture/'provenance.json').read_text())
        for name, digest in provenance['files'].items():
            self.assertEqual(hashlib.sha256((fixture/name).read_bytes()).hexdigest(), digest)
            shutil.copyfile(fixture/name, self.site/name)
        self.page('guide/index.html')
        self.search([{'location': '', 'title': 'Home', 'text': 'Visible'},
                     {'location': 'guide/', 'title': 'Guide', 'text': 'Visible'}])
        result, report = self.check()
        self.assertEqual(result.returncode, 0, report['errors'])
        self.assertEqual(report['search_entries'], 2)

    def test_supported_sitemap_and_matching_compressed_copy_pass(self):
        self.sitemap([self.site_url], compressed=True)
        result, report = self.check()
        self.assertEqual(result.returncode, 0, report['errors'])
        self.assertTrue(report['passed'])
        (self.site/'sitemap.xml.gz').write_bytes(gzip.compress(b'other', mtime=0))
        result, report = self.check()
        self.assertNotEqual(result.returncode, 0)
        self.assertTrue(any('content differs' in value for value in report['errors']))

    def test_unrelated_or_incomplete_xml_cannot_supply_canonical_routes(self):
        for xml in (
            f'<unrelated><loc>{self.site_url}</loc></unrelated>',
            f'<urlset xmlns="https://unrelated.example/"><url><loc>{self.site_url}</loc></url></urlset>',
            f'<urlset xmlns="{NS}"><loc>{self.site_url}</loc></urlset>',
            f'<urlset xmlns="{NS}" xmlns:x="https://extension.example/"><url><x:loc>{self.site_url}</x:loc></url></urlset>',
            f'<urlset xmlns="{NS}"><url><loc><value>{self.site_url}</value></loc></url></urlset>',
            '<urlset>',
        ):
            with self.subTest(xml=xml):
                (self.site/'sitemap.xml').write_text(xml)
                result, report = self.check()
                self.assertNotEqual(result.returncode, 0)
                self.assertTrue(any('sitemap.xml:' in value for value in report['errors']))

    def test_extension_locations_never_replace_or_expand_canonical_membership(self):
        (self.site/'sitemap.xml').write_text(f'<urlset xmlns="{NS}" xmlns:x="https://extension.example/">'
            f'<url><loc>{self.site_url}</loc><x:image><x:loc>https://media.example.org/image.png</x:loc></x:image></url></urlset>')
        result, report = self.check()
        self.assertEqual(result.returncode, 0, report['errors'])

    def test_duplicate_primary_routes_remain_refused(self):
        self.sitemap([self.site_url, self.site_url])
        result, report = self.check()
        self.assertNotEqual(result.returncode, 0)
        self.assertTrue(any('duplicate route' in value for value in report['errors']))
