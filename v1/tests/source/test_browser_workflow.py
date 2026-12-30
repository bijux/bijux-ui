"""Reconcile UI browser job declarations with source-owned evidence roles."""
from __future__ import annotations

import importlib.util
import json
from pathlib import Path
import subprocess
import unittest

ROOT = Path(__file__).resolve().parents[3]
WORKFLOW = ROOT / '.github/workflows/mkdocs-browser.yml'


def workflow():
    program = 'require "psych"; require "json"; puts JSON.generate(Psych.safe_load(File.read(ARGV[0]), aliases: true))'
    return json.loads(subprocess.check_output(['ruby', '-e', program, str(WORKFLOW)], text=True))


def collection():
    path = ROOT / 'v1/tests/bijux-docs/execution/workflow_collection.py'
    spec = importlib.util.spec_from_file_location('ui_browser_collection_contract', path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def expand(value, replacements):
    for key, replacement in replacements.items():
        value = value.replace('${{ matrix.' + key + ' }}', replacement)
    return value


class BrowserWorkflowTests(unittest.TestCase):
    def test_every_current_evidence_role_has_its_exact_job_and_upload(self):
        jobs = workflow()['jobs']
        roles = collection().registry()
        for role, spec in roles.items():
            replacements = {}
            if role == 'producer':
                owner = 'fixtures'
            elif role.startswith('browser-'):
                owner = 'browsers'
                batch, engine = role.removeprefix('browser-').rsplit('-', 1)
                replacements = {'batch': batch, 'engine': engine}
            elif role.startswith('renderer-'):
                owner, replacements = 'renderer', {'group': role.removeprefix('renderer-')}
            elif role == 'commands':
                owner = 'commands'
            elif role == 'persisted':
                owner = 'persisted'
            elif role == 'fault-public':
                owner = 'public'
            else:
                owner, replacements = 'faults', {'engine': role.removeprefix('fault-')}
            job = jobs[owner]
            with self.subTest(role=role):
                self.assertEqual(expand(job['name'], replacements), spec['job_name'])
                uploads = [step for step in job['steps'] if step.get('name') == spec['upload_step']]
                self.assertEqual(len(uploads), 1)
                artifact = expand(uploads[0]['with']['name'], replacements)
                self.assertEqual(artifact, spec['artifact_prefix'] + '-${{ github.sha }}-${{ github.run_attempt }}')
                self.assertLessEqual(job['timeout-minutes'], 10)

    def test_aggregate_requires_every_execution_owner_and_preserves_failure_evidence(self):
        job = workflow()['jobs']['navigation']
        self.assertEqual(set(job['needs']), {'plan', 'fixtures', 'browsers', 'renderer', 'commands', 'persisted', 'faults', 'public'})
        aggregate = next(step for step in job['steps'] if step.get('name') == 'Reconcile browser execution and controls')
        for name in ('FIXTURE_RESULT', 'BROWSER_RESULT', 'RENDERER_RESULT', 'COMMAND_RESULT',
                     'PERSISTED_RESULT', 'FAULT_BROWSER_RESULT', 'FAULT_PUBLIC_RESULT'):
            self.assertIn(name, aggregate['env'])
        self.assertEqual(aggregate['if'], 'always()')
        self.assertIn('workflow_controllers.py aggregate', aggregate['run'])
        downloads = [step for step in job['steps'] if 'download-artifact@' in step.get('uses', '')]
        self.assertEqual(len(downloads), 7)
        self.assertTrue(all(step.get('if') == '${{ github.run_attempt == 1 }}' for step in downloads))
        self.assertTrue(any(step.get('name') == 'Retain complete navigation qualification'
                            and step.get('if') == 'always()' for step in job['steps']))

    def test_shards_use_same_attempt_fixtures_or_explicit_recovery(self):
        jobs = workflow()['jobs']
        for owner in ('browsers', 'persisted', 'faults'):
            downloads = [step for step in jobs[owner]['steps'] if 'download-artifact@' in step.get('uses', '')]
            self.assertEqual(len(downloads), 1)
            self.assertEqual(downloads[0]['if'], '${{ needs.fixtures.outputs.attempt == github.run_attempt }}')
            trust = [step for step in jobs[owner]['steps'] if step.get('name') == 'Trust this checkout inside the isolated container']
            self.assertEqual([step['run'] for step in trust], ['git config --global --add safe.directory "$GITHUB_WORKSPACE"'])
        self.assertEqual(jobs['fixtures']['outputs']['attempt'], '${{ steps.identity.outputs.attempt }}')
        upload = next(step for step in jobs['fixtures']['steps']
                      if step.get('name') == 'Retain source-bound fixtures and canonical case inventory')
        paths = upload['with']['path'].splitlines()
        self.assertIn('artifacts/v1/bijux-docs/inventories/*.json', paths)
        self.assertNotIn('artifacts/v1/bijux-docs/inventories', paths)

    def test_producers_use_the_checked_runtime_without_local_actions(self):
        jobs = workflow()['jobs']
        for owner in ('fixtures', 'renderer', 'commands', 'public'):
            steps = jobs[owner]['steps']
            with self.subTest(owner=owner):
                self.assertTrue(any(step.get('run') == 'python -B v1/tests/bijux-docs/execution/setup_runtime.py'
                                    and step.get('id') == 'runtime' for step in steps))
                self.assertFalse(any(step.get('uses', '').startswith('./') for step in steps))

    def test_firefox_runs_with_a_home_owned_by_the_container_user(self):
        jobs = workflow()['jobs']
        for owner, name in (('browsers', 'Execute assigned browser journeys'),
                            ('faults', 'Execute browser fault controls')):
            step = next(step for step in jobs[owner]['steps'] if step.get('name') == name)
            self.assertNotIn('HOME', step['env'])
            self.assertIn('export HOME=/root\n', step['run'])
            self.assertIn('git config --global --add safe.directory "$GITHUB_WORKSPACE"\n', step['run'])

    def test_every_change_is_planned_before_selecting_browser_work(self):
        document = workflow()
        events = document.get('on', document.get('true'))
        self.assertIn('pull_request', events)
        self.assertFalse(events['pull_request'])
        self.assertNotIn('paths', events['push'])
        jobs = document['jobs']
        self.assertEqual(jobs['plan']['outputs']['mkdocs'], '${{ steps.ownership.outputs.mkdocs }}')
        ownership = next(step for step in jobs['plan']['steps'] if step.get('id') == 'ownership')
        self.assertIn('tooling/verification-plan.ts plan', ownership['run'])
        for name in ('fixtures', 'renderer', 'commands', 'public'):
            self.assertEqual(jobs[name]['if'], "needs.plan.outputs.mkdocs == 'true'")
        self.assertEqual(jobs['navigation']['if'], "always() && needs.plan.outputs.mkdocs == 'true'")


if __name__ == '__main__':
    unittest.main()
