"""Reconcile plain and compressed sitemaps with eligible built canonical routes."""
from __future__ import annotations
from pathlib import Path
import xml.etree.ElementTree as ET


NAMESPACE = 'http://www.sitemaps.org/schemas/sitemap/0.9'


def locations(root: ET.Element) -> list[str]:
    """Only direct sitemap URL locations can establish canonical membership."""
    tag = lambda name: '{'+NAMESPACE+'}'+name
    if root.tag != tag('urlset') or any(entry.tag != tag('url') for entry in root):
        raise ValueError('expected a namespaced urlset containing URL entries')
    urls = []
    for entry in root:
        primary = entry.findall(tag('loc'))
        if len(primary) != 1 or len(primary[0]) or not (primary[0].text or '').strip():
            raise ValueError('each URL entry requires one plain nonempty sitemap location')
        if any(field.tag.startswith('{'+NAMESPACE+'}') and field.tag not in {
                tag('loc'), tag('lastmod'), tag('changefreq'), tag('priority')} for field in entry):
            raise ValueError('unsupported sitemap URL field')
        urls.append(primary[0].text.strip())
    return urls


def validate_sitemaps(site: Path, canonical_routes: set[str]) -> list[str]:
    errors = []
    sitemap = site/'sitemap.xml'
    if not sitemap.is_file():
        errors.append('Selected artifact is missing sitemap.xml')
    else:
        try:
            urls = locations(ET.parse(sitemap).getroot())
            if len(urls) != len(set(urls)):
                errors.append('sitemap.xml: duplicate route entries')
            unknown = set(urls)-canonical_routes
            missing = canonical_routes-set(urls)
            if unknown:
                errors.append('sitemap.xml: noncanonical/nonproduction/excluded routes: '+', '.join(sorted(unknown)))
            if missing:
                errors.append('sitemap.xml: missing eligible canonical routes: '+', '.join(sorted(missing)))
        except ET.ParseError:
            errors.append('sitemap.xml: invalid XML')
        except ValueError as exc:
            errors.append('sitemap.xml: invalid structure: '+str(exc))
    compressed = site/'sitemap.xml.gz'
    if compressed.exists():
        import gzip
        from io import BytesIO
        try:
            plain = sitemap.read_bytes()
            if compressed.is_symlink() or gzip.GzipFile(fileobj=BytesIO(compressed.read_bytes())).read(len(plain)+1) != plain:
                errors.append('sitemap.xml.gz: content differs from the plain sitemap')
        except (OSError,EOFError):
            errors.append('sitemap.xml.gz: invalid compressed sitemap')
    return errors
