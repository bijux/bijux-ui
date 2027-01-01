"""Require disjoint, complete browser ownership and terminal shard evidence."""
from __future__ import annotations

import copy
import importlib.util
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[4]
SOURCE = ROOT / 'v1/tests/bijux-docs/execution/browser_partitions.py'
SPEC = importlib.util.spec_from_file_location('ui_browser_partitions', SOURCE)
PARTITIONS = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(PARTITIONS)


def inventory(profiles: list[str]) -> dict:
    projects = [{'name': f'{engine}-{profile}', 'engine': engine, 'count': 1}
                for engine in PARTITIONS.ENGINES for profile in profiles]
    return {'canonical_projects': projects,
            'cases': [{'id': project['name'] + '-case', 'project': project['name']} for project in projects]}


def inventories() -> dict:
    profiled = {'navigation', 'search-scope', 'contrast', 'content'}
    return {suite: inventory(list(PARTITIONS.REGISTRY['profiles']) if suite in profiled
                             else ['desktop'] if suite == 'registry-overflow' else ['phone'])
            for suite in PARTITIONS.SUITES}


def reports(assignments: dict) -> list:
    return [(group, suite, {'assigned_project_names': names, 'status': 'passed',
                            'qualification_kind': 'assigned_engine_shard'})
            for (group, suite), names in assignments.items()]


class BrowserPartitionRegressionTests(unittest.TestCase):
    def test_every_canonical_project_has_exactly_one_owner(self):
        data = inventories()
        assignments = PARTITIONS.plan(data)
        claimed = [(suite, name) for (_, suite), names in assignments.items() for name in names]
        expected = [(suite, project['name']) for suite, row in data.items() for project in row['canonical_projects']]
        self.assertCountEqual(claimed, expected)
        self.assertEqual(len(claimed), len(set(claimed)))
        self.assertEqual(assignments[('navigation-compact-webkit', 'navigation')], ['webkit-compact'])
        self.assertEqual(assignments[('search-scope-desktop-firefox', 'search-scope')], ['firefox-desktop'])

    def test_missing_or_overlapping_viewport_ownership_refuses(self):
        missing = copy.deepcopy(PARTITIONS.REGISTRY)
        del missing['groups']['navigation-compact']
        with self.assertRaisesRegex(ValueError, 'incomplete'):
            PARTITIONS.plan(inventories(), missing)
        for entry in ({'suite': 'navigation', 'profile': 'phone'}, {'suite': 'navigation'}):
            overlap = copy.deepcopy(PARTITIONS.REGISTRY)
            overlap['groups']['duplicate-navigation'] = [entry]
            with self.subTest(entry=entry), self.assertRaisesRegex(ValueError, 'Duplicate browser project ownership'):
                PARTITIONS.plan(inventories(), overlap)

    def test_contrast_assignments_preserve_every_engine_and_viewport(self):
        data = inventories()
        assignments = PARTITIONS.plan(data)
        for engine in PARTITIONS.ENGINES:
            for profile in PARTITIONS.REGISTRY['profiles']:
                with self.subTest(engine=engine, profile=profile):
                    self.assertEqual(assignments[(f'contrast-{profile}-{engine}', 'contrast')], [f'{engine}-{profile}'])
                    self.assertEqual(PARTITIONS.selection(f'contrast-{profile}', 'contrast', engine),
                                     {'BIJUX_UI_BROWSER_ENGINE': engine, 'BIJUX_UI_PROFILE': profile})
        missing = copy.deepcopy(PARTITIONS.REGISTRY)
        del missing['groups']['contrast-compact']
        with self.assertRaisesRegex(ValueError, 'incomplete'):
            PARTITIONS.plan(data, missing)

    def test_unknown_profiles_and_empty_partitions_refuse(self):
        for profile in ('', 'tablet', 'desktop'):
            registry = copy.deepcopy(PARTITIONS.REGISTRY)
            registry['groups']['navigation-controls'][0]['profile'] = profile
            with self.subTest(profile=profile), self.assertRaisesRegex(ValueError, 'Unknown viewport|owns no canonical'):
                PARTITIONS.plan(inventories(), registry)

    def test_missing_extra_duplicate_and_miscounted_inventory_refuses(self):
        for mutation in ('missing suite', 'extra suite', 'missing case', 'duplicate case', 'unknown engine', 'duplicate project'):
            data = inventories()
            if mutation == 'missing suite': data.pop('drawer')
            elif mutation == 'extra suite': data['unowned'] = inventory(['phone'])
            elif mutation == 'missing case': data['navigation']['cases'].pop()
            elif mutation == 'duplicate case': data['navigation']['cases'].append(data['navigation']['cases'][0])
            elif mutation == 'unknown engine': data['navigation']['canonical_projects'][0]['engine'] = 'unknown'
            else: data['navigation']['canonical_projects'].append(data['navigation']['canonical_projects'][0])
            with self.subTest(mutation=mutation), self.assertRaises(ValueError):
                PARTITIONS.plan(data)

    def test_complete_terminal_reports_pass_and_missing_or_duplicate_reports_refuse(self):
        assignments = PARTITIONS.plan(inventories())
        complete = reports(assignments)
        PARTITIONS.verify_reports(assignments, complete)
        for changed in (complete[:-1], complete + [complete[0]],
                        complete[:-1] + [('unknown-chromium', 'drawer', complete[0][2])]):
            with self.subTest(count=len(changed)), self.assertRaisesRegex(ValueError, 'Missing, duplicate or unexpected'):
                PARTITIONS.verify_reports(assignments, changed)

    def test_cross_viewport_receipt_swaps_refuse_even_when_counts_match(self):
        assignments = PARTITIONS.plan(inventories())
        complete = reports(assignments)
        first = next(i for i, row in enumerate(complete) if row[:2] == ('navigation-phone-chromium', 'navigation'))
        second = next(i for i, row in enumerate(complete) if row[:2] == ('navigation-desktop-chromium', 'navigation'))
        complete[first] = (*complete[first][:2], complete[second][2])
        complete[second] = (*complete[second][:2], {'assigned_project_names': ['chromium-phone'],
                                                   'status': 'passed', 'qualification_kind': 'assigned_engine_shard'})
        with self.assertRaisesRegex(ValueError, 'assigned engine/profile'):
            PARTITIONS.verify_reports(assignments, complete)

    def test_nonterminal_failed_and_diagnostic_receipts_refuse(self):
        assignments = PARTITIONS.plan(inventories())
        for field, value in (('status', 'running'), ('status', 'failed'), ('status', 'cancelled'),
                             ('qualification_kind', 'selected_diagnosis')):
            complete = reports(assignments)
            complete[0][2][field] = value
            with self.subTest(value=value), self.assertRaisesRegex(ValueError, 'nonterminal'):
                PARTITIONS.verify_reports(assignments, complete)

    def test_execution_selector_refuses_unowned_group_suite_or_engine(self):
        self.assertEqual(PARTITIONS.selection('navigation-phone', 'navigation', 'firefox'),
                         {'BIJUX_UI_BROWSER_ENGINE': 'firefox', 'BIJUX_UI_PROFILE': 'phone'})
        self.assertEqual(PARTITIONS.selection('navigation-controls', 'repository', 'webkit'),
                         {'BIJUX_UI_BROWSER_ENGINE': 'webkit'})
        for group, suite, engine in (('navigation-phone', 'drawer', 'firefox'), ('unknown', 'navigation', 'webkit'),
                                     ('navigation-phone', 'navigation', 'unknown')):
            with self.subTest(group=group, suite=suite, engine=engine), self.assertRaises(ValueError):
                PARTITIONS.selection(group, suite, engine)


if __name__ == '__main__':
    unittest.main()
