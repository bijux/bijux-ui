"""Create bounded built artifacts and invoke the maintained public checker."""
from __future__ import annotations
import gzip
from html import escape
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[4]
COMMAND = ROOT/'v1/shared/bijux-docs/tooling/quality/validate_site_routes.py'
NS = 'http://www.sitemaps.org/schemas/sitemap/0.9'


class ArtifactCase(unittest.TestCase):
    site_url = 'https://docs.example.org/product/'

    def setUp(self):
        parent = ROOT/'artifacts/publication-boundaries/tests'
        parent.mkdir(parents=True, exist_ok=True)
        self.temporary = tempfile.TemporaryDirectory(dir=parent)
        self.addCleanup(self.temporary.cleanup)
        self.repo = Path(self.temporary.name)
        self.site = self.repo/'artifacts/site'
        (self.site/'assets').mkdir(parents=True)
        (self.site/'assets/worker.js').write_text('self.onmessage = () => {};\n')
        (self.site/'search').mkdir()
        self.page('index.html')
        self.sitemap([self.site_url])
        self.search([{'location': '', 'title': 'Home', 'text': 'Visible content'}])

    def page(self, name, *, config=None, extra='', canonical=None, content=''):
        canonical = canonical or self.site_url + ('' if name == 'index.html' else name.removesuffix('index.html'))
        config = json.dumps({'search': self.site_url+'assets/worker.js'}) if config is None else config
        path = self.site/name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(f'<html><head><link rel="canonical" href="{escape(canonical, quote=True)}">{extra}</head>'
                        f'<body><h1 id="heading">Visible content</h1>{content}<script id="__config" type="application/json">{config}</script></body></html>')
        return path

    def sitemap(self, urls, *, compressed=False):
        text = f'<urlset xmlns="{NS}">'+''.join(f'<url><loc>{escape(url)}</loc></url>' for url in urls)+'</urlset>'
        path = self.site/'sitemap.xml'
        path.write_text(text)
        if compressed:
            (self.site/'sitemap.xml.gz').write_bytes(gzip.compress(path.read_bytes(), mtime=0))

    def search(self, entries):
        (self.site/'search/search_index.json').write_text(json.dumps({'docs': entries}))

    def check(self, *extra):
        result = subprocess.run([sys.executable, '-B', str(COMMAND), '--repo-root', str(self.repo),
            '--site-dir', 'artifacts/site', '--site-url', self.site_url, '--output', 'artifacts/report.json', *extra],
            capture_output=True, text=True)
        path = self.repo/'artifacts/report.json'
        report = json.loads(path.read_text()) if path.is_file() else None
        self.assertIsNotNone(report, result.stderr)
        self.assertNotIn('Traceback', result.stderr)
        return result, report
