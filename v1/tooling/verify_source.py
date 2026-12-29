#!/usr/bin/env python3
"""Verify the MkDocs source against an immutable GitHub tree."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import urllib.error
import urllib.request

REPOSITORY = 'bijux/bijux-ui'
PREFIX = 'v1/shared/bijux-docs/'


class NoRedirect(urllib.request.HTTPRedirectHandler):
    """Never forward an optional GitHub token to another endpoint."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def github(path: str) -> dict:
    headers = {'Accept': 'application/vnd.github+json', 'User-Agent': 'bijux-ui-source-verifier'}
    token = os.environ.get('GH_TOKEN')
    if token:
        headers['Authorization'] = 'Bearer ' + token
    request = urllib.request.Request('https://api.github.com/' + path, headers=headers)
    with urllib.request.build_opener(NoRedirect).open(request, timeout=30) as response:
        value = json.load(response)
    if not isinstance(value, dict):
        raise ValueError('GitHub returned an invalid source response')
    return value


def verify_tree(source: Path, tree: dict) -> int:
    if (any(path.is_symlink() for path in (source, *source.parents))
            or not source.is_dir() or tree.get('truncated') is not False):
        raise ValueError('Source directory or complete GitHub tree is unavailable')
    expected = {}
    for entry in tree.get('tree', []):
        name = entry.get('path', '')
        if not name.startswith(PREFIX) or entry.get('type') == 'tree':
            continue
        relative = name.removeprefix(PREFIX)
        if (not relative or any(part in ('', '.', '..') for part in relative.split('/'))
                or entry.get('type') != 'blob' or entry.get('mode') not in ('100644', '100755')
                or not re.fullmatch('[a-f0-9]{40}', entry.get('sha', ''))):
            raise ValueError('GitHub source contains an unsupported entry: ' + name)
        if relative in expected:
            raise ValueError('GitHub source contains a duplicate entry: ' + name)
        expected[relative] = (entry['sha'], entry['mode'] == '100755')
    if not expected:
        raise ValueError('GitHub tree does not contain the MkDocs source')
    actual = {}
    for path in source.rglob('*'):
        if path.is_symlink():
            raise ValueError('MkDocs source contains a symbolic link: ' + str(path))
        if path.is_dir():
            continue
        if not path.is_file() or path.stat().st_nlink != 1:
            raise ValueError('MkDocs source contains an unsupported file: ' + str(path))
        data = path.read_bytes()
        actual[path.relative_to(source).as_posix()] = (
            hashlib.sha1(b'blob ' + str(len(data)).encode() + b'\0' + data).hexdigest(),
            bool(path.stat().st_mode & 0o111),
        )
    if actual != expected:
        raise ValueError('MkDocs source does not match the exact GitHub tree')
    return len(actual)


def verify(source: Path, commit: str, pull: int | None = None) -> dict:
    if not re.fullmatch('[a-f0-9]{40}', commit):
        raise ValueError('An exact full commit SHA is required')
    if pull is None:
        comparison = github(f'repos/{REPOSITORY}/compare/{commit}...main')
        if comparison.get('merge_base_commit', {}).get('sha') != commit:
            raise ValueError('Source commit is not an ancestor of the GitHub main branch')
        scope = 'main-history'
    else:
        pr = github(f'repos/{REPOSITORY}/pulls/{pull}')
        head = pr.get('head', {})
        if (pr.get('state') != 'open' or head.get('sha') != commit
                or (head.get('repo') or {}).get('full_name') != REPOSITORY):
            raise ValueError('Source commit does not match the open pull request head')
        scope = 'pull-request-candidate'
    tree = github(f'repos/{REPOSITORY}/git/trees/{commit}?recursive=1')
    count = verify_tree(source, tree)
    if pull is None:
        comparison = github(f'repos/{REPOSITORY}/compare/{commit}...main')
        if comparison.get('merge_base_commit', {}).get('sha') != commit:
            raise ValueError('Main branch changed during source verification')
    else:
        pr = github(f'repos/{REPOSITORY}/pulls/{pull}')
        head = pr.get('head', {})
        if (pr.get('state') != 'open' or head.get('sha') != commit
                or (head.get('repo') or {}).get('full_name') != REPOSITORY):
            raise ValueError('Pull request changed during source verification')
    return {'repository': REPOSITORY, 'commit': commit, 'scope': scope, 'files': count}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source', required=True, type=Path)
    parser.add_argument('--commit', required=True)
    parser.add_argument('--pull', type=int, help='verify an open PR candidate rather than main history')
    args = parser.parse_args()
    try:
        print(json.dumps(verify(args.source, args.commit, args.pull), sort_keys=True))
    except (ValueError, OSError, urllib.error.URLError, json.JSONDecodeError) as error:
        parser.exit(1, f'ERROR: {error}\n')


if __name__ == '__main__':
    main()
