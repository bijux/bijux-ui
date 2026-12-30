"""Local publication fixtures for transferred renderer behavior tests.

The fixture uses local source verification and does not grant publication authority.
"""
from __future__ import annotations

import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

V1 = Path(__file__).resolve().parents[2]


class RendererFixture:
    def setUp(self):
        parent = V1.parent / 'artifacts/v1/generated-publication-fixtures'
        parent.mkdir(parents=True, exist_ok=True)
        self.sandbox = tempfile.TemporaryDirectory(dir=parent)
        self.addCleanup(self.sandbox.cleanup)
        self.base = Path(self.sandbox.name)
        self.repo = self.base / 'consumer'
        self.shared = self.repo / '.bijux/shared/bijux-docs'
        shutil.copytree(V1 / 'shared/bijux-docs', self.shared, ignore=shutil.ignore_patterns('__pycache__', '*.pyc'))
        self.git(self.repo, 'init', '-q')
        self.git(self.repo, 'config', 'user.email', 'fixture@bijux.invalid')
        self.git(self.repo, 'config', 'user.name', 'Bijux fixture')
        path = self.shared / 'tooling/scripts/project_bijux_docs.py'
        spec = importlib.util.spec_from_file_location('generated_fixture_projector', path)
        projector = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(projector)
        projector.apply(self.repo, self.shared)
        self.url = 'https://bijux.io/bijux-core/'
        self.site = self.repo / 'artifacts/docs/site'
        (self.site / 'search').mkdir(parents=True)
        (self.site / 'assets').mkdir()
        (self.site / 'index.html').write_text('<html><body>Previously qualified fixture</body></html>')
        (self.repo / 'docs/index.md').write_text('# Fixture\n')
        self.report = self.repo / 'artifacts/website-security/site-verification.json'
        self.env = {**os.environ, 'BIJUX_STD_LOCAL_VERIFY': '1', 'DOCS_PYTHON': sys.executable,
                    'DOCS_SITE_DIR': 'artifacts/docs/site', 'SITE_URL': self.url,
                    'PYTHONDONTWRITEBYTECODE': '1'}
        self.git(self.repo, 'add', '.bijux', 'docs')
        self.git(self.repo, 'commit', '-qm', 'test(docs): retain local renderer fixture')

    @staticmethod
    def git(root, *args):
        return subprocess.run(['git', '-C', str(root), *args], capture_output=True, text=True, check=True)

    def make_profile(self, python):
        self.ui = self.base / 'ui'
        (self.ui / 'v1/makes').mkdir(parents=True)
        shutil.copytree(V1 / 'makes/python', self.ui / 'v1/makes/python')
        shared = self.ui / 'v1/shared/bijux-docs'
        shared.parent.mkdir(parents=True)
        shared.symlink_to(self.shared, target_is_directory=True)
        sync = self.ui / 'v1/tooling/sync_docs.sh'
        sync.parent.mkdir(parents=True)
        sync.write_text('#!/bin/sh\nset -eu\ntest "$1" = --check\nexport BIJUX_DOCS_SOURCE_MODE=local-verification\n'
                        f'exec "{sys.executable}" "{self.shared}/tooling/scripts/project_bijux_docs.py" "{self.repo}" "{self.shared}" --check\n')
        for args in (('init', '-q'), ('config', 'user.name', 'Bijux fixture'),
                     ('config', 'user.email', 'fixture@bijux.invalid'),
                     ('remote', 'add', 'origin', 'https://github.com/bijux/bijux-ui.git'),
                     ('add', 'v1/makes/python'), ('commit', '-qm', 'test(docs): retain Make fixture')):
            self.git(self.ui, *args)
        ref = self.git(self.ui, 'rev-parse', 'HEAD').stdout.strip()
        self.env.update(BIJUX_UI_ROOT=str(self.ui), BIJUX_UI_REF=ref)
        (self.repo / 'Makefile').write_text(
            'PROJECT_DIR := $(CURDIR)\nPROJECT_ARTIFACTS_DIR := artifacts\n'
            'MKDOCS_CFG := $(CURDIR)/mkdocs.yml\n'
            f'DOCS_PYTHON := {python}\n'
            'DOCS_BUILD_CONFIG_FILE := $(CURDIR)/mkdocs.yml\nDOCS_CHECK_CONFIG_FILE := $(CURDIR)/mkdocs.yml\n'
            'DOCS_BUILD_SITE_DIR := $(CURDIR)/artifacts/docs/site\nDOCS_CHECK_SITE_DIR := $(CURDIR)/artifacts/docs/site\n'
            'DOCS_BUILD_PREPARE_TARGETS :=\nDOCS_CHECK_PREPARE_TARGETS :=\nDOCS_BUILD_FLAGS := --strict\n'
            f'include {self.ui}/v1/makes/python/ci/docs.mk\n')
