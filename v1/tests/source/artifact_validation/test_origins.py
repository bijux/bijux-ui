"""Compare complete origins while preserving authored link exceptions."""
import json
from .support import ArtifactCase


class OriginTests(ArtifactCase):
    def test_http_worker_is_not_owned_by_an_https_site(self):
        self.page('index.html', config=json.dumps({'search': self.site_url.replace('https:', 'http:')+'assets/worker.js'}))
        result, report = self.check()
        self.assertNotEqual(result.returncode, 0)
        self.assertTrue(any('search worker' in value for value in report['errors']))

    def test_default_https_port_and_host_case_preserve_worker_and_search_ownership(self):
        origin = 'https://DOCS.example.org:443/product/'
        self.page('index.html', config=json.dumps({'search': origin+'assets/worker.js'}))
        self.search([{'location': origin, 'title': 'Home', 'text': 'Visible content'}])
        result, report = self.check()
        self.assertEqual(result.returncode, 0, report['errors'])

    def test_other_schemes_hosts_ports_and_credentials_remain_outside(self):
        for origin in ['http://docs.example.org/product/', 'https://other.example.org/product/',
                       'https://docs.example.org:8443/product/', 'https://docs.example.org:0/product/',
                       'https://user:password@docs.example.org/product/']:
            with self.subTest(origin=origin):
                self.page('index.html', config=json.dumps({'search': origin+'assets/worker.js'}))
                self.search([{'location': origin, 'title': 'Home', 'text': 'Visible content'}])
                result, report = self.check()
                self.assertNotEqual(result.returncode, 0)
                self.assertTrue(any('Search entry' in value for value in report['errors']))
                self.assertTrue(any('search worker' in value for value in report['errors']))

    def test_declared_development_and_external_links_do_not_grant_worker_authority(self):
        local = 'http://localhost:9000/example'
        self.page('index.html', content=f'<a href="{local}">Local authored example</a><a href="https://outside.example.org/">External</a>')
        policy = self.repo/'development-links.json'
        policy.write_text(json.dumps({'schema': 1, 'exceptions': [
            {'route': 'index.html', 'url': local, 'purpose': 'Document a local development command example'}]}))
        result, report = self.check('--development-link-policy', 'development-links.json')
        self.assertEqual(result.returncode, 0, report['errors'])
        self.assertTrue(report['development_links'][0]['exempted'])
        self.page('index.html', config=json.dumps({'search': local}))
        result, report = self.check('--development-link-policy', 'development-links.json')
        self.assertNotEqual(result.returncode, 0)
