"""Refuse unavailable, foreign and stale candidate release identities."""
import copy
import json
import os
from pathlib import Path
import tempfile
import subprocess
import unittest
from unittest.mock import patch

from v1.tooling.distribution import admission, contracts

SOURCE = 'a' * 40
EXECUTED_STEPS = [
    'Enforce MkDocs module boundaries', 'Run npm audit --prefix v1/tests/bijux-docs',
    'Run npm audit --prefix v1/shared/bijux-docs/tooling/diagrams',
    'Run npm ci --prefix v1/tests/bijux-docs',
    'Run python -m venv --without-pip "$GITHUB_WORKSPACE/artifacts/v1/mkdocs-python"',
    'Check generated browser ownership',
    'Install pinned diagram build dependencies',
    'Run python -B v1/tests/source/generated_suite.py --source --workers 4',
    'Retain source test inventory',
    'Run bash v1/tests/source/development_clean_checkout.sh',
    'Retain clean-checkout evidence',
    'Run bash v1/tests/source/native_publication_installer.sh',
    'Reconcile current engine execution',
]


def native():
    return {'GITHUB_SHA': SOURCE, 'GITHUB_REPOSITORY': admission.REPOSITORY,
            'GITHUB_REPOSITORY_ID': str(admission.REPOSITORY_ID), 'GITHUB_REPOSITORY_OWNER_ID': str(admission.OWNER_ID),
            'GITHUB_REF': 'refs/heads/main', 'GITHUB_EVENT_NAME': 'workflow_dispatch', 'GITHUB_ACTOR': 'bijux',
            'GITHUB_ACTOR_ID': str(admission.OWNER_ID), 'GITHUB_TRIGGERING_ACTOR': 'bijux',
            'GITHUB_API_URL': 'https://api.github.com', 'GITHUB_SERVER_URL': 'https://github.com',
            'GITHUB_WORKFLOW_REF': admission.REPOSITORY + '/' + admission.WORKFLOW + '@refs/heads/main',
            'GITHUB_WORKFLOW_SHA': SOURCE}


def metadata():
    return {'': {'id': admission.REPOSITORY_ID, 'full_name': admission.REPOSITORY,
                 'owner': {'id': admission.OWNER_ID}, 'default_branch': 'main'},
            'git/ref/heads/main': {'object': {'type': 'commit', 'sha': SOURCE}},
            'actions/workflows/mkdocs-unit.yml/runs?head_sha=' + SOURCE + '&event=push&per_page=100':
                {'total_count': 1, 'workflow_runs': [{'id': 42, 'head_sha': SOURCE, 'head_branch': 'main', 'event': 'push',
                 'path': admission.GATE, 'repository': {'id': admission.REPOSITORY_ID}, 'check_suite_id': 77, 'status': 'completed',
                 'conclusion': 'success', 'run_attempt': 2}]},
            'actions/workflows/mkdocs-unit.yml/runs?head_sha=' + SOURCE + '&event=workflow_dispatch&per_page=100':
                {'total_count': 0, 'workflow_runs': []},
            'actions/runs/42/attempts/2/jobs?per_page=100': {'total_count': 9, 'jobs': [{'id': 84, 'name': 'mkdocs-unit',
                 'run_id': 42, 'run_attempt': 2, 'head_sha': SOURCE, 'status': 'completed', 'conclusion': 'success',
                 'steps': [{'name': name, 'status': 'completed', 'conclusion': 'success'}
                           for name in EXECUTED_STEPS]},
                {'id': 85, 'name': 'consumer-publication-proof', 'run_id': 42, 'run_attempt': 2, 'head_sha': SOURCE,
                 'status': 'completed', 'conclusion': 'skipped', 'steps': []},
                *[{'id': 90 + index, 'name': 'catalogue / ' + group, 'run_id': 42, 'run_attempt': 2,
                   'head_sha': SOURCE, 'status': 'completed', 'conclusion': 'success',
                   'steps': [{'name': name, 'status': 'completed', 'conclusion': 'success'}
                             for name in ('Qualify catalogue group', 'Retain catalogue group evidence')]}
                  for index, group in enumerate(('source', 'renderer', 'typed-entrypoint', 'tracked-entrypoint'))],
                {'id': 99, 'name': 'mkdocs-package', 'run_id': 42, 'run_attempt': 2, 'head_sha': SOURCE,
                 'status': 'completed', 'conclusion': 'success',
                 'steps': [{'name': name, 'status': 'completed', 'conclusion': 'success'}
                           for name in ('Build and verify installed MkDocs package', 'Retain installed consumer receipts')]},
                {'id': 200, 'name': 'mkdocs-quality', 'run_id': 42, 'run_attempt': 2, 'head_sha': SOURCE,
                 'status': 'completed', 'conclusion': 'success',
                 'steps': [{'name': name, 'status': 'completed', 'conclusion': 'success'}
                           for name in ('Install pinned MkDocs quality tools', 'Run MkDocs quality checks')]},
                {'id': 201, 'name': 'mkdocs-image', 'run_id': 42, 'run_attempt': 2, 'head_sha': SOURCE,
                 'status': 'completed', 'conclusion': 'success',
                 'steps': [{'name': 'Build and verify MkDocs runtime image', 'status': 'completed', 'conclusion': 'success'}]}]},
            'check-runs/84': {'id': 84, 'name': 'mkdocs-unit', 'head_sha': SOURCE,
                              'status': 'completed', 'conclusion': 'success',
                              'app': {'id': 15368}, 'check_suite': {'id': 77}}}


class DistributionAdmissionTests(unittest.TestCase):
    def test_native_source_actor_host_event_and_workflow_are_closed(self):
        self.assertEqual(admission.context(native()), SOURCE)
        for key in native():
            with self.subTest(key=key), self.assertRaises(ValueError):
                admission.context({**native(), key: 'unavailable'})

    def test_current_main_and_exact_current_attempt_job_pass(self):
        self.assertEqual(admission.current(SOURCE, metadata().__getitem__),
                         {'schema': 1, 'line': 'mkdocs', 'source': SOURCE, 'gate_event': 'push', 'gate_run': 42, 'gate_attempt': 2, 'gate_job': 84})

    def test_wrong_failed_missing_and_incomplete_gate_metadata_refuse(self):
        for section in ['repository', 'main', 'history', 'run', 'job']:
            for change in ['missing', 'wrong']:
                data = metadata()
                target = {'repository': data[''], 'main': data['git/ref/heads/main']['object'],
                          'history': next(value for key, value in data.items() if key.startswith('actions/workflows/')),
                          'run': next(value for key, value in data.items() if key.startswith('actions/workflows/'))['workflow_runs'][0],
                          'job': data['actions/runs/42/attempts/2/jobs?per_page=100']['jobs'][0]}[section]
                field = {'repository': 'id', 'main': 'sha', 'history': 'total_count', 'run': 'conclusion', 'job': 'head_sha'}[section]
                if change == 'missing': target.pop(field)
                else: target[field] = 'wrong'
                with self.subTest(section=section, change=change), self.assertRaises(ValueError):
                    admission.current(SOURCE, data.__getitem__)

    def test_newer_failed_retry_and_changed_main_cannot_reuse_old_success(self):
        data = metadata()
        history = next(value for key, value in data.items() if key.startswith('actions/workflows/'))
        history['workflow_runs'].append({**history['workflow_runs'][0], 'id': 43, 'conclusion': 'failure'})
        history['total_count'] = 2
        with self.assertRaises(ValueError): admission.current(SOURCE, data.__getitem__)
        data = metadata()
        count = 0
        def observe(path):
            nonlocal count
            if path == 'git/ref/heads/main':
                count += 1
                if count == 2: return {'object': {'type': 'commit', 'sha': 'b' * 40}}
            return data[path]
        with self.assertRaises(ValueError): admission.current(SOURCE, observe)

    def test_unknown_physical_jobs_boolean_attempts_and_inactive_jobs_refuse(self):
        for change in ['extra', 'boolean-attempt', 'cancelled', 'wrong-run', 'stale-attempt', 'boolean-job']:
            data = metadata()
            run = next(value for key, value in data.items() if key.startswith('actions/workflows/'))['workflow_runs'][0]
            jobs = data['actions/runs/42/attempts/2/jobs?per_page=100']
            if change == 'extra': jobs['total_count'] += 1; jobs['jobs'].append(copy.deepcopy(jobs['jobs'][0]))
            elif change == 'boolean-attempt': run['run_attempt'] = True
            elif change == 'cancelled': jobs['jobs'][0]['conclusion'] = 'cancelled'
            elif change == 'wrong-run': jobs['jobs'][0]['run_id'] = 43
            elif change == 'stale-attempt': jobs['jobs'][0]['run_attempt'] = 1
            else: jobs['jobs'][0]['id'] = True
            with self.subTest(change=change), self.assertRaises(ValueError): admission.current(SOURCE, data.__getitem__)

    def test_targeted_unit_rerun_recovers_only_the_original_skipped_role(self):
        data = metadata()
        current = data['actions/runs/42/attempts/2/jobs?per_page=100']
        original = copy.deepcopy(current)
        for job in original['jobs']:
            job['id'] += 10
            job['run_attempt'] = 1
        data['actions/runs/42/attempts/1/jobs?per_page=100'] = original
        current['jobs'].pop(1)
        current['total_count'] = 8
        self.assertEqual(admission.current(SOURCE, data.__getitem__)['gate_job'], 84)
        for change in ('executed-exclusion', 'wrong-attempt', 'wrong-source'):
            altered = copy.deepcopy(data)
            skipped = altered['actions/runs/42/attempts/1/jobs?per_page=100']['jobs'][1]
            if change == 'executed-exclusion': skipped.update(conclusion='success', steps=[{'name': 'unexpected'}])
            elif change == 'wrong-attempt': skipped['run_attempt'] = 2
            else: skipped['head_sha'] = 'b' * 40
            with self.subTest(change=change), self.assertRaises(ValueError): admission.current(SOURCE, altered.__getitem__)

    def test_skipped_or_duplicate_renderer_work_cannot_qualify_a_candidate(self):
        for change in ['skipped', 'missing', 'duplicate', 'dispatch-executed', 'dispatch-missing', 'package-missing', 'package-step-skipped', 'quality-missing', 'quality-step-skipped', 'image-missing', 'image-step-skipped']:
            data = metadata()
            jobs = data['actions/runs/42/attempts/2/jobs?per_page=100']
            steps = jobs['jobs'][0]['steps']
            if change == 'skipped': steps[0]['conclusion'] = 'skipped'
            elif change == 'missing': steps.pop(0)
            elif change == 'duplicate': steps.append(copy.deepcopy(steps[0]))
            elif change == 'dispatch-executed': jobs['jobs'][1]['conclusion'] = 'success'
            elif change == 'package-step-skipped': jobs['jobs'][6]['steps'][0]['conclusion'] = 'skipped'
            elif change == 'quality-step-skipped': jobs['jobs'][7]['steps'][0]['conclusion'] = 'skipped'
            elif change == 'image-step-skipped': jobs['jobs'][8]['steps'][0]['conclusion'] = 'skipped'
            else:
                jobs['jobs'].pop(6 if change == 'package-missing' else 7 if change == 'quality-missing' else 8 if change == 'image-missing' else 1); jobs['total_count'] = 8
                data['actions/runs/42/attempts/1/jobs?per_page=100'] = {'total_count': 0, 'jobs': []}
            with self.subTest(change=change), self.assertRaises(ValueError):
                admission.current(SOURCE, data.__getitem__)

    def test_missing_or_skipped_catalogue_evidence_cannot_qualify_a_candidate(self):
        for name in ('Qualify catalogue group', 'Retain catalogue group evidence'):
            for change in ('missing', 'skipped'):
                data = metadata()
                steps = data['actions/runs/42/attempts/2/jobs?per_page=100']['jobs'][2]['steps']
                step = next(row for row in steps if row['name'] == name)
                if change == 'missing':
                    steps.remove(step)
                else:
                    step['conclusion'] = 'skipped'
                with self.subTest(name=name, change=change), self.assertRaises(ValueError):
                    admission.current(SOURCE, data.__getitem__)

    def test_missing_duplicate_failed_or_stale_catalogue_shard_is_refused(self):
        for change in ('missing', 'duplicate', 'failed', 'stale', 'wrong-source'):
            data = metadata()
            jobs = data['actions/runs/42/attempts/2/jobs?per_page=100']
            if change == 'missing':
                jobs['jobs'].pop(); jobs['total_count'] -= 1
                data['actions/runs/42/attempts/1/jobs?per_page=100'] = {'total_count': 0, 'jobs': []}
            elif change == 'duplicate':
                jobs['jobs'][3]['name'] = jobs['jobs'][2]['name']
            elif change == 'failed':
                jobs['jobs'][2]['conclusion'] = 'failure'
            elif change == 'stale':
                jobs['jobs'][2]['run_attempt'] = 1
            else:
                jobs['jobs'][2]['head_sha'] = 'b' * 40
            with self.subTest(change=change), self.assertRaises(ValueError):
                admission.current(SOURCE, data.__getitem__)

    def test_targeted_shard_retry_uses_latest_physical_result_for_each_owner(self):
        data = metadata()
        original = copy.deepcopy(data['actions/runs/42/attempts/2/jobs?per_page=100'])
        for item in original['jobs']:
            item['run_attempt'] = 1
        original['jobs'][2]['conclusion'] = 'failure'
        retry = copy.deepcopy(original['jobs'][2])
        retry.update(id=190, run_attempt=2, conclusion='success')
        run = {'id': 42, 'run_attempt': 2}
        current = {'total_count': 1, 'jobs': [retry]}
        self.assertEqual(admission.gate_job(current, run, SOURCE, [original])['name'], 'mkdocs-unit')
        for change in ('failed-latest', 'stale-source', 'missing-history', 'failed-other'):
            old, now, history = copy.deepcopy(original), copy.deepcopy(current), None
            history = [old]
            if change == 'failed-latest': now['jobs'][0]['conclusion'] = 'failure'
            elif change == 'stale-source': old['jobs'][3]['head_sha'] = 'b' * 40
            elif change == 'missing-history': history = []
            else: old['jobs'][3]['conclusion'] = 'failure'
            with self.subTest(change=change), self.assertRaises(ValueError):
                admission.gate_job(now, run, SOURCE, history)
        second = {'total_count': 1, 'jobs': [copy.deepcopy(retry)]}
        second['jobs'][0]['conclusion'] = 'failure'
        third = {'total_count': 1, 'jobs': [copy.deepcopy(original['jobs'][3])]}
        third['jobs'][0].update(id=191, run_attempt=3)
        with self.assertRaises(ValueError):
            admission.gate_job(third, {'id': 42, 'run_attempt': 3}, SOURCE, [original, second])

    def test_catalogue_workflow_has_one_bounded_job_per_required_owner(self):
        path = Path(__file__).resolve().parents[3] / '.github/workflows/mkdocs-unit.yml'
        program = 'require "psych"; require "json"; puts JSON.generate(Psych.safe_load(File.read(ARGV[0]), aliases: true))'
        workflow = json.loads(subprocess.check_output(['ruby', '-e', program, str(path)], text=True))
        unit = workflow['jobs']['mkdocs-unit']
        shard = workflow['jobs']['catalogue']
        self.assertEqual(unit['timeout-minutes'], 6)
        self.assertEqual(shard['timeout-minutes'], 6)
        self.assertFalse(shard['strategy']['fail-fast'])
        groups = shard['strategy']['matrix']['group']
        self.assertEqual(len(groups), len(set(groups)))
        self.assertEqual({'catalogue / ' + group for group in groups}, admission.CATALOGUE_ROLES)
        step = next(item for item in shard['steps'] if item.get('name') == 'Qualify catalogue group')
        self.assertEqual(step['timeout-minutes'], 5)
        self.assertIn('execution.py', step['run'])
        self.assertIn(' verify ', step['run'])
        self.assertTrue(any(item.get('name') == 'Retain catalogue group evidence' for item in shard['steps']))

    def test_observed_success_with_skipped_renderer_remains_ineligible(self):
        # Push run 52670287828 reported a successful job without executing the renderer.
        fixture = Path(__file__).parent / 'distribution/fixtures/skipped-renderer-push.json'
        jobs = json.loads(fixture.read_text())
        source = jobs['jobs'][0]['head_sha']
        data = metadata()
        data['git/ref/heads/main']['object']['sha'] = source
        old_history = next(key for key in data if key.startswith('actions/workflows/'))
        history = data.pop(old_history)
        run = history['workflow_runs'][0]
        run.update(id=52670287828, head_sha=source, run_attempt=1)
        data[f'actions/workflows/mkdocs-unit.yml/runs?head_sha={source}&event=push&per_page=100'] = history
        data[f'actions/workflows/mkdocs-unit.yml/runs?head_sha={source}&event=workflow_dispatch&per_page=100'] = {'total_count': 0, 'workflow_runs': []}
        data['actions/runs/52670287828/attempts/1/jobs?per_page=100'] = jobs
        with self.assertRaises(ValueError):
            admission.current(source, data.__getitem__)

    def test_wrong_check_producer_or_suite_cannot_qualify_a_candidate(self):
        for field, value in [('app', {'id': 1}), ('check_suite', {'id': 78}),
                             ('head_sha', 'b' * 40), ('conclusion', 'failure')]:
            data = metadata()
            data['check-runs/84'][field] = value
            with self.subTest(field=field), self.assertRaises(ValueError):
                admission.current(SOURCE, data.__getitem__)

    def test_owner_can_qualify_full_current_source_without_a_selected_push(self):
        data = metadata()
        push_key = f'actions/workflows/mkdocs-unit.yml/runs?head_sha={SOURCE}&event=push&per_page=100'
        dispatch_key = f'actions/workflows/mkdocs-unit.yml/runs?head_sha={SOURCE}&event=workflow_dispatch&per_page=100'
        run = data[push_key]['workflow_runs'][0]
        run.update(event='workflow_dispatch', actor={'id': admission.OWNER_ID},
                   triggering_actor={'id': admission.OWNER_ID})
        data[push_key] = {'total_count': 0, 'workflow_runs': []}
        data[dispatch_key] = {'total_count': 1, 'workflow_runs': [run]}
        self.assertEqual(admission.current(SOURCE, data.__getitem__)['gate_run'], 42)
        for actor in ('actor', 'triggering_actor'):
            changed = copy.deepcopy(data)
            changed[dispatch_key]['workflow_runs'][0][actor]['id'] = 1
            with self.subTest(actor=actor), self.assertRaises(ValueError):
                admission.current(SOURCE, changed.__getitem__)

    def test_dispatch_keeps_full_source_and_consumer_proofs_separate(self):
        path = Path(__file__).resolve().parents[3] / '.github/workflows/mkdocs-unit.yml'
        program = 'require "psych"; require "json"; puts JSON.generate(Psych.safe_load(File.read(ARGV[0]), aliases: true))'
        document = json.loads(subprocess.check_output(['ruby', '-e', program, str(path)], text=True))
        events = document.get('on', document.get('true'))
        self.assertEqual(events['workflow_dispatch']['inputs']['purpose']['options'], ['consumer', 'release'])
        jobs = document['jobs']
        self.assertIn("inputs.purpose == 'release'", jobs['mkdocs-unit']['if'])
        self.assertIn("inputs.purpose == 'consumer'", jobs['consumer-publication-proof']['if'])
        self.assertIn("inputs.purpose == 'release'", jobs['mkdocs-unit']['env']['BIJUX_UI_FORCE_FULL'])

    def test_newer_consumer_dispatch_does_not_replace_release_proof(self):
        data = metadata()
        dispatch_key = f'actions/workflows/mkdocs-unit.yml/runs?head_sha={SOURCE}&event=workflow_dispatch&per_page=100'
        run = copy.deepcopy(data[f'actions/workflows/mkdocs-unit.yml/runs?head_sha={SOURCE}&event=push&per_page=100']['workflow_runs'][0])
        run.update(id=43, event='workflow_dispatch', actor={'id': admission.OWNER_ID},
                   triggering_actor={'id': admission.OWNER_ID})
        data[dispatch_key] = {'total_count': 1, 'workflow_runs': [run]}
        jobs = copy.deepcopy(data['actions/runs/42/attempts/2/jobs?per_page=100'])
        for job in jobs['jobs']:
            job['id'] += 2
            job['run_id'] = 43
        jobs['jobs'][0].update(conclusion='skipped', steps=[])
        jobs['jobs'][1].update(conclusion='success', steps=[{'name': 'consumer proof'}])
        for shard in jobs['jobs'][2:]:
            shard.update(conclusion='skipped', steps=[])
        data['actions/runs/43/attempts/2/jobs?per_page=100'] = jobs
        self.assertEqual(admission.current(SOURCE, data.__getitem__)['gate_run'], 42)
        collapsed = copy.deepcopy(data)
        group = collapsed['actions/runs/43/attempts/2/jobs?per_page=100']
        group['jobs'] = group['jobs'][:3] + group['jobs'][-3:]
        group['jobs'][2]['name'] = 'catalogue'
        group['total_count'] = 6
        self.assertEqual(admission.current(SOURCE, collapsed.__getitem__)['gate_run'], 42)
        targeted = copy.deepcopy(data)
        original = copy.deepcopy(targeted['actions/runs/43/attempts/2/jobs?per_page=100'])
        for item in original['jobs']:
            item['id'] += 100
            item['run_attempt'] = 1
        original['jobs'][1]['conclusion'] = 'failure'
        targeted['actions/runs/43/attempts/1/jobs?per_page=100'] = original
        selected = targeted['actions/runs/43/attempts/2/jobs?per_page=100']
        selected['jobs'] = [selected['jobs'][1]]
        selected['total_count'] = 1
        self.assertEqual(admission.current(SOURCE, targeted.__getitem__)['gate_run'], 42)
        jobs['jobs'][2].update(conclusion='success', steps=[{'name': 'unexpected release work'}])
        with self.assertRaises(ValueError):
            admission.current(SOURCE, data.__getitem__)

    def test_same_source_dispatch_on_another_branch_does_not_replace_main_proof(self):
        data = metadata()
        dispatch_key = f'actions/workflows/mkdocs-unit.yml/runs?head_sha={SOURCE}&event=workflow_dispatch&per_page=100'
        run = copy.deepcopy(data[f'actions/workflows/mkdocs-unit.yml/runs?head_sha={SOURCE}&event=push&per_page=100']['workflow_runs'][0])
        run.update(id=43, event='workflow_dispatch', head_branch='topic')
        data[dispatch_key] = {'total_count': 1, 'workflow_runs': [run]}
        self.assertEqual(admission.current(SOURCE, data.__getitem__)['gate_run'], 42)

    def test_candidate_can_read_check_producer_without_write_permissions(self):
        path = Path(__file__).resolve().parents[3] / '.github/workflows/mkdocs-candidate.yml'
        program = 'require "psych"; require "json"; puts JSON.generate(Psych.safe_load(File.read(ARGV[0]), aliases: true))'
        document = json.loads(subprocess.check_output(['ruby', '-e', program, str(path)], text=True))
        self.assertEqual(document['jobs']['build']['permissions'],
                         {'contents': 'read', 'actions': 'read', 'checks': 'read', 'attestations': 'read'})
        self.assertIn('Run python -B v1/tests/source/generated_suite.py --source --workers 4', admission.REQUIRED_GATE_STEPS)
        self.assertFalse(any(step.get('run') == 'python -B -m unittest discover -s v1/tests/source'
                             for step in document['jobs']['build']['steps']))
        for name in ('stage', 'promote'):
            job = document['jobs'][name]
            self.assertEqual(job['permissions']['actions'], 'read')
            self.assertEqual(job['permissions']['checks'], 'read')
            self.assertTrue(any('setup-node@' in step.get('uses', '') for step in job['steps']))
        stage = document['jobs']['stage']['steps']
        admission_step = next(i for i, step in enumerate(stage) if step.get('name') == 'Recheck current source and UI qualification')
        publish_step = next(i for i, step in enumerate(stage) if step.get('id') == 'stage')
        self.assertLess(admission_step, publish_step)

    def test_first_release_recovery_runs_without_publication_permissions(self):
        path = Path(__file__).resolve().parents[3] / '.github/workflows/mkdocs-candidate.yml'
        program = 'require "psych"; require "json"; puts JSON.generate(Psych.safe_load(File.read(ARGV[0]), aliases: true))'
        document = json.loads(subprocess.check_output(['ruby', '-e', program, str(path)], text=True))
        recovery = document['jobs']['source-recovery']
        self.assertEqual(recovery['permissions'], {'contents': 'read'})
        self.assertIn('source-recovery', document['jobs']['verify']['needs'])
        self.assertTrue(all(document['jobs'][name]['timeout-minutes'] <= 8
                            for name in ('build', 'stage', 'source-recovery', 'gnss-consumer', 'verify',
                                         'promote', 'support', 'publish-support')))
        self.assertTrue(any(step.get('name') == 'Bind source recovery to this producer attempt' for step in recovery['steps']))
        for job in (recovery, document['jobs']['gnss-consumer']):
            checkout = next(step for step in job['steps'] if step.get('with', {}).get('repository') == 'bijux/bijux-gnss')
            self.assertEqual(checkout['with']['fetch-depth'], 0)
        selector = next(step['run'] for step in recovery['steps'] if step.get('id') == 'recovery-source')
        artifacts = Path(__file__).resolve().parents[3] / 'artifacts/v1/recovery-selector'
        artifacts.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=artifacts) as directory:
            root = Path(directory)
            policy = root / 'v1/distribution/first-release-source.json'
            policy.parent.mkdir(parents=True)
            output = root / 'output'
            env = {**os.environ, 'GITHUB_OUTPUT': str(output)}
            policy.write_text(json.dumps({'revision': SOURCE}))
            valid = subprocess.run(['bash', '-e', '-c', selector], cwd=root, env=env, capture_output=True)
            self.assertEqual(valid.returncode, 0, valid.stderr.decode())
            self.assertEqual(output.read_text(), 'revision=' + SOURCE + '\n')
            output.unlink()
            policy.write_text(json.dumps({'revision': 'invalid'}))
            invalid = subprocess.run(['bash', '-e', '-c', selector], cwd=root, env=env, capture_output=True)
            self.assertNotEqual(invalid.returncode, 0)
            self.assertFalse(output.exists())
        self.assertEqual(document['jobs']['gnss-consumer']['permissions'], {'contents': 'read'})
        self.assertIn('gnss-consumer', document['jobs']['promote']['needs'])
        self.assertEqual(document['jobs']['publish-support']['permissions']['contents'], 'write')
        self.assertNotIn('packages', document['jobs']['publish-support']['permissions'])

    def test_current_profile_and_image_labels_keep_both_lines_separate(self):
        profile, digest = contracts.profile()
        value = {'Id': 'sha256:' + 'c' * 64, 'Os': 'linux', 'Architecture': 'amd64',
                 'Config': {'User': '65532:65532', 'Entrypoint': ['python', '-m', 'mkdocs'],
                 'Labels': {'org.opencontainers.image.source': 'https://github.com/bijux/bijux-ui',
                            'org.opencontainers.image.revision': SOURCE, 'io.bijux.ui.line': 'mkdocs',
                            'io.bijux.ui.interface': 'bijux-ui/mkdocs-image@1', 'io.bijux.ui.runtime-profile.sha256': digest}}}
        self.assertEqual(contracts.image(value, SOURCE, digest), value['Id'])
        for key in value['Config']['Labels']:
            changed = copy.deepcopy(value);changed['Config']['Labels'][key] = 'node'
            with self.subTest(key=key), self.assertRaises(ValueError): contracts.image(changed, SOURCE, digest)
        self.assertFalse(profile['historical_production_profile_compatibility'])

    def test_profile_changes_need_complete_explicit_runtime_and_advisory_identity(self):
        original, _ = contracts.profile()
        parent = contracts.ROOT.parent / 'artifacts/v1/profile-controls'
        parent.mkdir(parents=True, exist_ok=True)
        lock = contracts.ROOT / 'shared/bijux-docs/security/runtime/requirements.lock'
        packaging = {name: (contracts.ROOT / 'distribution' / name).read_bytes()
                     for name in ['packaging-tools.lock', 'packaging-payloads.json', 'git-package.json']}
        with tempfile.TemporaryDirectory(dir=parent) as directory:
            root = Path(directory)
            (root / 'distribution').mkdir()
            target = root / 'shared/bijux-docs/security/runtime/requirements.lock'
            target.parent.mkdir(parents=True);target.write_bytes(lock.read_bytes())
            for name, data in packaging.items(): (root / 'distribution' / name).write_bytes(data)
            (root / 'distribution/runtime-profile.json').write_text(json.dumps(original))
            with patch.object(contracts, 'ROOT', root):
                contracts.profile()
                for key, value in [('schema', True), ('unknown', 'input'), ('advisory_freshness_seconds', 86401),
                                   ('required_advisory_scopes', []), ('historical_production_profile_compatibility', True),
                                   ('release_platforms', ['linux/arm64']), ('runtime', {**original['runtime'], 'version': '3.11.17'}),
                                   ('runtime', {**original['runtime'], 'ensurepip': 0}),
                                   ('packaging_tools', {**original['packaging_tools'], 'setuptools': '79.0.1'})]:
                    (root / 'distribution/runtime-profile.json').write_text(json.dumps({**original, key: value}))
                    with self.subTest(key=key), self.assertRaises(ValueError): contracts.profile()
                (root / 'distribution/runtime-profile.json').write_text(json.dumps(original))
                for name, data in packaging.items():
                    path = root / 'distribution' / name
                    path.write_bytes(data + b'\n')
                    with self.subTest(changed_policy=name), self.assertRaises(ValueError): contracts.profile()
                    path.write_bytes(data)

    def test_checkout_uses_ordinary_clean_git_despite_redirecting_environment(self):
        parent = contracts.ROOT.parent / 'artifacts/v1/checkout-controls'
        parent.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=parent) as directory:
            root = Path(directory)
            def git(*args):
                return subprocess.check_output(['git', '-C', str(root), *args], text=True).strip()
            git('init', '--quiet');git('remote', 'add', 'origin', 'https://github.com/bijux/bijux-ui.git')
            (root / 'input').write_text('accepted')
            git('add', 'input');git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--quiet', '-m', 'accepted source')
            source = git('rev-parse', 'HEAD')
            with patch.dict(admission.os.environ, {'GIT_DIR': str(root / 'missing'), 'GIT_WORK_TREE': str(parent),
                                                  'GIT_CONFIG_COUNT': '1', 'GIT_CONFIG_KEY_0': 'core.worktree', 'GIT_CONFIG_VALUE_0': str(parent)}):
                admission.checkout(source, root)
            (root / 'input').write_text('changed')
            with self.assertRaises(ValueError): admission.checkout(source, root)
            (root / 'input').write_text('accepted')
            git('remote', 'set-url', 'origin', 'https://github.com/other/other.git')
            with self.assertRaises(ValueError): admission.checkout(source, root)

    def test_revocation_inventory_denies_image_and_source_and_malformed_records(self):
        parent = contracts.ROOT.parent / 'artifacts/v1/revocation-controls'
        parent.mkdir(parents=True, exist_ok=True)
        reference = contracts.IMAGE + '@sha256:' + 'd' * 64
        with tempfile.TemporaryDirectory(dir=parent) as directory:
            root = Path(directory);(root / 'distribution').mkdir()
            file = root / 'distribution/revocations.json'
            record = {'image': reference, 'source': SOURCE, 'reason': 'controlled refusal',
                      'review': 'https://github.com/bijux/bijux-ui/pull/102'}
            with patch.object(contracts, 'ROOT', root):
                file.write_text(json.dumps({'schema': 1, 'line': 'mkdocs', 'images': []}))
                contracts.not_revoked(reference, SOURCE)
                for row in [record, {**record, 'image': contracts.IMAGE + '@sha256:' + 'e' * 64}, {'unknown': True}]:
                    file.write_text(json.dumps({'schema': 1, 'line': 'mkdocs', 'images': [row]}))
                    with self.assertRaises(ValueError): contracts.not_revoked(reference, SOURCE)
