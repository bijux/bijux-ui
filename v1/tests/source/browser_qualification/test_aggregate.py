"""Reject contradictory JUnit project totals even when root totals pass."""
import copy
import hashlib
import importlib.util
from pathlib import Path
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[4]
SOURCE = ROOT / 'v1/tests/bijux-docs/reporting/aggregate.py'
SPEC = importlib.util.spec_from_file_location('ui_browser_aggregate', SOURCE)
AGGREGATE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(AGGREGATE)


def evidence(junit):
    data = (b'<testsuites tests="1" failures="0" errors="0" skipped="0">'
            b'<testsuite hostname="desktop" tests="1"><testcase name="reader"/></testsuite></testsuites>')
    junit.write_bytes(data)
    project = {'name': 'desktop', 'engine': 'chromium', 'count': 1}
    case = {'id': 'one', 'project': 'desktop', 'title': 'reader'}
    inventory = {'qualification_scope': 'navigation', 'source_identity': {'head': 'a' * 40},
                 'fixture_identity': 'fixture', 'canonical_projects': [project], 'cases': [case]}
    report = {key: inventory[key] for key in ('qualification_scope', 'source_identity', 'fixture_identity', 'canonical_projects')}
    report.update(status='passed', qualification_kind='assigned_engine_shard', assigned_project_names=['desktop'],
                  expected_cases=[case], projects={'desktop': {'expected': 1, 'executed': 1, 'passed': 1, 'failed': 0, 'skipped': 0}},
                  results=[{'case_id': 'one', 'project': 'desktop', 'status': 'passed', 'retry': 0, 'errors': [],
                            'annotations': [{'type': 'browser-version', 'description': 'current'}]}],
                  junit={'path': str(junit), 'sha256': hashlib.sha256(data).hexdigest()})
    return inventory, report


class BrowserAggregateTests(unittest.TestCase):
    def test_distinct_fixture_scopes_require_distinct_physical_junit_evidence(self):
        with tempfile.TemporaryDirectory(dir=ROOT / 'artifacts') as directory:
            junit = Path(directory) / 'navigation.xml'
            inventory, report = evidence(junit)
            other_inventory, other_report = copy.deepcopy(inventory), copy.deepcopy(report)
            other_inventory['qualification_scope'] = other_report['qualification_scope'] = 'search'
            with self.assertRaisesRegex(ValueError, 'physical JUnit'):
                AGGREGATE.aggregate([inventory, other_inventory], [report, other_report])
            other = Path(directory) / 'search.xml'
            other.write_bytes(junit.read_bytes())
            other_report['junit']['path'] = str(other)
            self.assertEqual(AGGREGATE.aggregate([inventory, other_inventory], [report, other_report])['executed_cases'], 2)
            other.unlink()
            other.hardlink_to(junit)
            with self.assertRaisesRegex(ValueError, 'physical JUnit'):
                AGGREGATE.aggregate([inventory, other_inventory], [report, other_report])

    def test_invalid_scope_and_duplicate_project_contract_are_refused(self):
        with tempfile.TemporaryDirectory(dir=ROOT / 'artifacts') as directory:
            inventory, report = evidence(Path(directory) / 'junit.xml')
            self.assertEqual(AGGREGATE.aggregate([inventory], [report])['executed_cases'], 1)
            for scope in (None, '', 42, True):
                bad_inventory, bad_report = copy.deepcopy(inventory), copy.deepcopy(report)
                bad_inventory['qualification_scope'] = bad_report['qualification_scope'] = scope
                with self.subTest(scope=scope), self.assertRaises(ValueError):
                    AGGREGATE.aggregate([bad_inventory], [bad_report])
            bad_inventory, bad_report = copy.deepcopy(inventory), copy.deepcopy(report)
            bad_inventory['canonical_projects'].append(copy.deepcopy(bad_inventory['canonical_projects'][0]))
            bad_report['canonical_projects'] = copy.deepcopy(bad_inventory['canonical_projects'])
            with self.assertRaisesRegex(ValueError, 'canonical project'):
                AGGREGATE.aggregate([bad_inventory], [bad_report])

    def test_child_status_cannot_contradict_a_passing_root(self):
        with tempfile.TemporaryDirectory(dir=ROOT / 'artifacts') as directory:
            junit = Path(directory) / 'junit.xml'
            project = {'name': 'desktop', 'engine': 'chromium', 'count': 1}
            case = {'id': 'one', 'project': 'desktop', 'title': 'reader'}
            inventory = {'qualification_scope': 'navigation', 'source_identity': {'head': 'a' * 40},
                         'fixture_identity': 'fixture', 'canonical_projects': [project], 'cases': [case]}
            report = {key: inventory[key] for key in ('qualification_scope', 'source_identity', 'fixture_identity', 'canonical_projects')}
            report.update(status='passed', qualification_kind='assigned_engine_shard', assigned_project_names=['desktop'],
                          expected_cases=[case], projects={'desktop': {'expected': 1, 'executed': 1, 'passed': 1, 'failed': 0, 'skipped': 0}},
                          results=[{'case_id': 'one', 'project': 'desktop', 'status': 'passed', 'retry': 0, 'errors': [],
                                    'annotations': [{'type': 'browser-version', 'description': 'current'}]}])
            for attribute in (None, 'failures', 'errors', 'skipped'):
                child = '' if attribute is None else f' {attribute}="1"'
                data = (f'<testsuites tests="1" failures="0" errors="0" skipped="0"><testsuite hostname="desktop" tests="1"{child}>'
                        '<testcase name="reader"/></testsuite></testsuites>').encode()
                junit.write_bytes(data)
                report['junit'] = {'path': str(junit), 'sha256': hashlib.sha256(data).hexdigest()}
                with self.subTest(attribute=attribute):
                    if attribute is None:
                        self.assertEqual(AGGREGATE.aggregate([inventory], [report])['executed_cases'], 1)
                    else:
                        with self.assertRaisesRegex(ValueError, 'project reports a nonpassing status'):
                            AGGREGATE.aggregate([inventory], [report])
            junit.write_text('<testsuites tests="1" failures="0" errors="0" skipped="0"><testsuite hostname="desktop" tests="1"><testcase name="reader"/></testsuite></testsuites>')
            report['junit']['sha256'] = hashlib.sha256(junit.read_bytes()).hexdigest()
            for change in ({'retry': False}, {'errors': ''}, {'errors': {}}, {'duration_ms': -1},
                           {'duration_ms': float('nan')}, {'duration_ms': float('inf')}, {'duration_ms': 10**400},
                           {'duration_ms': True}, {'title': False},
                           {'annotations': [{'type': 'browser-version', 'description': 42}]},
                           {'annotations': [{'type': 'browser-version', 'description': '  '}]}):
                changed = copy.deepcopy(report)
                changed['results'][0].update(change)
                with self.subTest(change=change), self.assertRaises(ValueError):
                    AGGREGATE.aggregate([inventory], [changed])
