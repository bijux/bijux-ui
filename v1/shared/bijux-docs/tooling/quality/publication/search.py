"""Verify native Material search index, worker delivery and same-site destinations."""
from __future__ import annotations
import json
from pathlib import Path
from .routes import Document, resolve


def validate(site: Path, site_url: str, docs: dict[Path, Document], *, verified_readers: dict | None = None) -> tuple[list[str], int]:
    errors = []
    entries = []
    index = site/'search/search_index.json'
    if not index.is_file():
        errors.append('Search index is absent from the selected production artifact')
    else:
        try:
            body = json.loads(index.read_text(encoding='utf-8'))
            entries = body['docs']
            if not isinstance(entries,list) or not entries:
                raise ValueError('Search corpus is empty or not a list')
        except (OSError,UnicodeError,json.JSONDecodeError,KeyError,TypeError,ValueError) as exc:
            errors.append(f'Search index is invalid: {type(exc).__name__}')
            entries = []
    qualified = 0
    for number, entry in enumerate(entries):
        if not isinstance(entry,dict) or not isinstance(entry.get('location'),str) or not isinstance(entry.get('title'),str) or not entry.get('title') or not isinstance(entry.get('text'),str):
            errors.append(f'Search entry {number}: incomplete location/title/text contract')
            continue
        try:
            target, fragment = resolve(site,site_url,site_url,entry['location'])
        except ValueError:
            errors.append(f'Search entry {number}: destination is malformed or escapes the selected artifact')
            continue
        if target is None or target not in docs:
            errors.append(f'Search entry {number}: destination escapes this product or is not a built HTML route')
            continue
        if fragment and fragment not in docs[target].ids:
            errors.append(f'Search entry {number}: destination anchor is missing')
            continue
        # Native search eligibility is independent of external noindex directives.
        qualified += 1
    if qualified != len(entries):
        errors.append(f'Search coverage is incomplete: {qualified} of {len(entries)} entries qualified')
    worker_targets = set()
    verified_readers = verified_readers or {}
    for path,doc in docs.items():
        if path.name == '404.html' or doc.redirect:
            continue
        reader = verified_readers.get(path.relative_to(site).as_posix())
        if reader is not None:
            if doc.config:
                errors.append(f'{path.relative_to(site)}: standalone report cannot impersonate Material configuration')
            continue
        try:
            config = json.loads(doc.config)
            if not isinstance(config,dict):
                raise ValueError('configuration must be an object')
        except (json.JSONDecodeError,TypeError,ValueError):
            errors.append(f'{path.relative_to(site)}: native search configuration is absent or invalid')
            continue
        worker = config.get('search')
        if not isinstance(worker,str) or not worker:
            errors.append(f'{path.relative_to(site)}: native search worker is not configured')
            continue
        try:
            target,_ = resolve(site,site_url,doc.url,worker)
            if target is None or not target.is_file() or target.suffix != '.js' or target.stat().st_size == 0:
                errors.append(f'{path.relative_to(site)}: configured search worker is absent/empty/outside the artifact')
            else:
                worker_targets.add(target)
        except (OSError,ValueError):
            errors.append(f'{path.relative_to(site)}: configured search worker is malformed or escapes the selected artifact')
    if not worker_targets:
        errors.append('No delivered native search worker was qualified')
    return errors,qualified
