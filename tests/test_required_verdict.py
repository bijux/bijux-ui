"""The required UI verdict must refuse incomplete or substituted evidence."""
import copy
import unittest
from unittest.mock import patch

from tooling.verification import observe, required
from v1.tests.source.test_distribution_admission import EXECUTED_STEPS

HEAD = 'a' * 40
CHECKOUT = 'b' * 40


def run():
    return {'id': 42, 'head_sha': HEAD, 'head_branch': 'feature', 'event': 'pull_request',
            'path': '.github/workflows/mkdocs-browser.yml', 'repository': {'id': 1494041149},
            'head_repository': {'id': 1494041149}, 'status': 'completed', 'conclusion': 'success',
            'run_attempt': 1, 'check_suite_id': 77}


def receipt():
    return {'status': 'passed', 'source_identity': {'head': CHECKOUT},
            'producer_envelope': {'source_head': CHECKOUT, 'workflow_run_id': '42', 'workflow_attempt': '1'},
            'executed_cases': 1, 'renderer_controls': {'status': 'passed'},
            'persisted_native_reader': {'status': 'passed'}, 'frontend_faults': {'status': 'passed'},
            'publication_commands': {'status': 'passed'}}


class RequiredVerdictTests(unittest.TestCase):
    def test_latest_matching_run_must_finish_successfully(self):
        history = {'total_count': 1, 'workflow_runs': [run()]}
        self.assertEqual(required.selected_run(history, HEAD, 'feature', 'pull_request',
                                               '.github/workflows/mkdocs-browser.yml', 1494041149)['id'], 42)
        for field, value in [('head_sha', 'c' * 40), ('head_branch', 'other'), ('event', 'push'),
                             ('path', '.github/workflows/other.yml'), ('conclusion', 'cancelled'),
                             ('run_attempt', True), ('repository', {'id': 1})]:
            changed = copy.deepcopy(history)
            changed['workflow_runs'][0][field] = value
            with self.subTest(field=field), self.assertRaises(ValueError):
                required.selected_run(changed, HEAD, 'feature', 'pull_request',
                                      '.github/workflows/mkdocs-browser.yml', 1494041149)
        history['workflow_runs'][0]['status'] = 'in_progress'
        with self.assertRaises(required.Pending):
            required.selected_run(history, HEAD, 'feature', 'pull_request',
                                  '.github/workflows/mkdocs-browser.yml', 1494041149)

    def test_browser_receipt_binds_source_run_and_all_controls(self):
        required.browser_receipt(receipt(), run(), HEAD, CHECKOUT)
        for field in ('renderer_controls', 'persisted_native_reader', 'frontend_faults', 'publication_commands'):
            changed = receipt(); changed[field]['status'] = 'failed'
            with self.subTest(field=field), self.assertRaises(ValueError):
                required.browser_receipt(changed, run(), HEAD, CHECKOUT)
        for field, value in [('status', 'failed'), ('executed_cases', 0), ('source_identity', {'head': HEAD})]:
            changed = receipt(); changed[field] = value
            with self.subTest(field=field), self.assertRaises(ValueError):
                required.browser_receipt(changed, run(), HEAD, CHECKOUT)
        changed = receipt(); changed['producer_envelope']['workflow_run_id'] = '43'
        with self.assertRaises(ValueError): required.browser_receipt(changed, run(), HEAD, CHECKOUT)

    def test_recovery_receipt_requires_current_attempt_and_checkout(self):
        current = run(); current['run_attempt'] = 2
        value = receipt()
        with self.assertRaises(ValueError): required.browser_receipt(value, current, HEAD, CHECKOUT)
        value['workflow_input_admission'] = {'collector': {'run_id': 42, 'attempt': 2, 'head': HEAD,
                                                            'checkout_sha': CHECKOUT}, 'roles': {'producer': {}}}
        required.browser_receipt(value, current, HEAD, CHECKOUT, expected_roles={'producer'})
        value['workflow_input_admission']['collector']['attempt'] = 1
        with self.assertRaises(ValueError): required.browser_receipt(value, current, HEAD, CHECKOUT, expected_roles={'producer'})

    def test_first_attempt_requires_every_browser_role_and_trusted_producer(self):
        names = {'mkdocs / browser plan', 'mkdocs / navigation', 'webkit-phone'}
        jobs = [{'id': n + 1, 'name': name, 'run_id': 42, 'head_sha': HEAD, 'run_attempt': 1,
                 'status': 'completed', 'conclusion': 'success'} for n, name in enumerate(sorted(names))]
        population = {'total_count': len(jobs), 'jobs': jobs}
        aggregate = required.browser_job(population, run(), HEAD, names)
        check = {'id': aggregate['id'], 'name': aggregate['name'], 'head_sha': HEAD, 'status': 'completed',
                 'conclusion': 'success', 'app': {'id': 15368}, 'check_suite': {'id': 77}}
        required.producer(check, run(), aggregate, HEAD)
        for change in ('missing-webkit', 'duplicate', 'stale-attempt', 'failed'):
            changed = copy.deepcopy(population)
            if change == 'missing-webkit': changed['jobs'].pop(); changed['total_count'] -= 1
            elif change == 'duplicate': changed['jobs'].append(copy.deepcopy(changed['jobs'][0])); changed['total_count'] += 1
            elif change == 'stale-attempt': changed['jobs'][0]['run_attempt'] = 2
            else: changed['jobs'][0]['conclusion'] = 'failure'
            with self.subTest(change=change), self.assertRaises(ValueError):
                required.browser_job(changed, run(), HEAD, names)
        check['app']['id'] = 1
        with self.assertRaises(ValueError): required.producer(check, run(), aggregate, HEAD)

    def test_recovery_job_falls_back_to_authenticated_suite_when_attempt_listing_fails(self):
        current = run(); current['run_attempt'] = 2
        job = {'id': 84, 'name': 'mkdocs / navigation', 'run_id': 42, 'run_attempt': 2,
               'head_sha': HEAD, 'status': 'completed', 'conclusion': 'success'}
        data = {'check-suites/77/check-runs?per_page=100':
                    {'total_count': 1, 'check_runs': [{'id': 84, 'name': 'mkdocs / navigation'}]},
                'actions/jobs/84': job}
        with patch.object(observe, 'jobs', side_effect=required.Pending('unavailable')):
            self.assertEqual(observe.browser_population(data.__getitem__, current), {'total_count': 1, 'jobs': [job]})
            current['run_attempt'] = 1
            with self.assertRaises(required.Pending): observe.browser_population(data.__getitem__, current)

    def test_selected_node_failure_and_missing_integration_are_not_green(self):
        self.assertEqual(required.node_verdict('success'), None)
        for outcome in ('failure', 'cancelled', 'skipped', ''):
            with self.subTest(outcome=outcome), self.assertRaises(ValueError): required.node_verdict(outcome)
        job = {'id': 84, 'name': 'integration', 'run_id': 42, 'head_sha': HEAD,
               'run_attempt': 1, 'status': 'completed', 'conclusion': 'success',
               'steps': [{'name': 'Reconcile current engine execution', 'status': 'completed', 'conclusion': 'success'}]}
        self.assertEqual(required.integration_job({'total_count': 1, 'jobs': [job]}, run(), HEAD)['id'], 84)
        for conclusion in ('failure', 'cancelled', 'skipped'):
            changed = copy.deepcopy(job); changed['conclusion'] = conclusion
            with self.subTest(conclusion=conclusion), self.assertRaises(ValueError):
                required.integration_job({'total_count': 1, 'jobs': [changed]}, run(), HEAD)
        with self.assertRaises(ValueError): required.integration_job({'total_count': 0, 'jobs': []}, run(), HEAD)

    def test_complete_verdict_refuses_failed_unit_missing_browser_and_failed_integration(self):
        context = {'head': HEAD, 'checkout': CHECKOUT, 'branch': 'feature', 'event': 'pull_request',
                   'repository': 'bijux/bijux-ui', 'head_repository': 1494041149, 'run_id': 1, 'attempt': 1}
        plan = {'head': HEAD, 'node': True, 'mkdocs': True}
        common = {'head_sha': HEAD, 'head_branch': 'feature', 'event': 'pull_request',
                  'repository': {'id': 1494041149}, 'head_repository': {'id': 1494041149},
                  'status': 'completed', 'conclusion': 'success', 'run_attempt': 1}
        current = {**common, 'id': 1, 'path': observe.VERIFY, 'check_suite_id': 71}
        unit = {**common, 'id': 2, 'path': observe.UNIT, 'check_suite_id': 72}
        browser = {**common, 'id': 3, 'path': observe.BROWSER, 'check_suite_id': 73}
        def job(ident, name, run_id, steps=None, conclusion='success'):
            return {'id': ident, 'name': name, 'run_id': run_id, 'run_attempt': 1, 'head_sha': HEAD,
                    'status': 'completed', 'conclusion': conclusion, 'steps': steps or []}
        def check(item, suite):
            return {'id': item['id'], 'name': item['name'], 'head_sha': HEAD, 'status': 'completed',
                    'conclusion': 'success', 'app': {'id': 15368}, 'check_suite': {'id': suite}}
        integration = job(11, 'integration', 1, [{'name': 'Reconcile current engine execution',
                                                   'status': 'completed', 'conclusion': 'success'}])
        unit_job = job(21, 'mkdocs-unit', 2, [{'name': name, 'status': 'completed', 'conclusion': 'success'}
                                             for name in EXECUTED_STEPS])
        dispatch = job(22, 'consumer-publication-proof', 2, conclusion='skipped')
        plan_job = job(31, 'mkdocs / browser plan', 3)
        fixture = job(32, 'mkdocs / navigation fixtures', 3)
        aggregate = job(33, 'mkdocs / navigation', 3)
        unit_key = f'actions/workflows/mkdocs-unit.yml/runs?head_sha={HEAD}&event=pull_request&per_page=100'
        browser_key = f'actions/workflows/mkdocs-browser.yml/runs?head_sha={HEAD}&event=pull_request&per_page=100'
        data = {'actions/runs/1': current,
                'actions/runs/1/attempts/1/jobs?per_page=100': {'total_count': 1, 'jobs': [integration]},
                unit_key: {'total_count': 1, 'workflow_runs': [unit]},
                'actions/runs/2/attempts/1/jobs?per_page=100': {'total_count': 2, 'jobs': [unit_job, dispatch]},
                browser_key: {'total_count': 1, 'workflow_runs': [browser]},
                'actions/runs/3/attempts/1/jobs?per_page=100': {'total_count': 3, 'jobs': [plan_job, fixture, aggregate]},
                'check-runs/11': check(integration, 71), 'check-runs/21': check(unit_job, 72),
                'check-runs/33': check(aggregate, 73)}
        value = receipt(); value['producer_envelope']['workflow_run_id'] = '3'
        with patch.object(observe, 'role_registry', return_value={'producer': {'job_name': 'mkdocs / navigation fixtures'}}), \
             patch.object(observe, 'browser_artifact', return_value=value):
            self.assertEqual(observe.evaluate(data.__getitem__, None, context, plan, 'success')['browser_run'], 3)
            for change in ('unit', 'browser', 'integration', 'producer'):
                changed = copy.deepcopy(data)
                if change == 'unit': changed['actions/runs/2/attempts/1/jobs?per_page=100']['jobs'][0]['conclusion'] = 'failure'
                elif change == 'browser': changed['actions/runs/3/attempts/1/jobs?per_page=100']['jobs'].pop(); changed['actions/runs/3/attempts/1/jobs?per_page=100']['total_count'] -= 1
                elif change == 'integration': changed['actions/runs/1/attempts/1/jobs?per_page=100']['jobs'][0]['conclusion'] = 'failure'
                else: changed['check-runs/33']['app']['id'] = 1
                with self.subTest(change=change), self.assertRaises(ValueError):
                    observe.evaluate(changed.__getitem__, None, context, plan, 'success')


if __name__ == '__main__':
    unittest.main()
