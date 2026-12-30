"""Reconcile source-bound UI workflow evidence for the required check."""
from __future__ import annotations


class Pending(Exception):
    """A matching execution has not finished yet."""


def require(condition: bool, message: str) -> None:
    if not condition:
        raise ValueError(message)


def node_verdict(outcome: str) -> None:
    require(outcome == 'success', 'Node execution did not reconcile successfully')


def selected_run(history: dict, head: str, branch: str, event: str, path: str, head_repository: int) -> dict:
    runs = history.get('workflow_runs')
    count = history.get('total_count')
    require(type(count) is int and 0 <= count <= 100 and isinstance(runs, list) and len(runs) == count,
            'workflow run history is incomplete')
    if not runs:
        raise Pending('matching workflow has not started')
    require(all(isinstance(run, dict) and type(run.get('id')) is int and run['id'] > 0
                and run.get('head_sha') == head and run.get('head_branch') == branch
                and run.get('event') == event and run.get('path') == path
                and run.get('repository', {}).get('id') == 1494041149
                and run.get('head_repository', {}).get('id') == head_repository
                and type(run.get('run_attempt')) is int and run['run_attempt'] > 0 for run in runs),
            'workflow history contains foreign or invalid execution')
    require(len({run['id'] for run in runs}) == len(runs), 'workflow run history contains duplicates')
    latest = max(runs, key=lambda run: run['id'])
    if latest.get('status') != 'completed':
        raise Pending('matching workflow has not finished')
    require(latest.get('conclusion') == 'success', 'latest matching workflow did not pass')
    return latest


def integration_job(population: dict, run: dict, head: str) -> dict:
    jobs = population.get('jobs')
    require(type(population.get('total_count')) is int and isinstance(jobs, list)
            and population['total_count'] == len(jobs), 'integration job population is incomplete')
    matches = [job for job in jobs if isinstance(job, dict) and job.get('name') == 'integration']
    require(len(matches) == 1, 'integration job is missing or duplicated')
    job = matches[0]
    require(type(job.get('id')) is int and job['id'] > 0 and job.get('run_id') == run['id']
            and job.get('run_attempt') == run['run_attempt'] and job.get('head_sha') == head,
            'integration job identity differs')
    if job.get('status') != 'completed':
        raise Pending('integration execution has not finished')
    require(job.get('conclusion') == 'success', 'integration execution did not pass')
    steps = job.get('steps')
    require(isinstance(steps, list), 'integration steps are unavailable')
    matches = [step for step in steps if isinstance(step, dict) and step.get('name') == 'Reconcile current engine execution']
    require(len(matches) == 1 and matches[0].get('status') == 'completed'
            and matches[0].get('conclusion') == 'success', 'integration parent and work reconciliation did not pass')
    return job


def browser_job(population: dict, run: dict, head: str, expected: set[str]) -> dict:
    jobs = population.get('jobs')
    count = population.get('total_count')
    require(type(count) is int and 0 < count <= 100 and isinstance(jobs, list) and len(jobs) == count,
            'browser job population is incomplete')
    require(all(isinstance(job, dict) and type(job.get('id')) is int and job['id'] > 0
                and job.get('run_id') == run['id'] and job.get('run_attempt') == run['run_attempt']
                and job.get('head_sha') == head and job.get('status') == 'completed'
                and job.get('conclusion') == 'success' for job in jobs), 'browser job did not pass in this attempt')
    names = [job.get('name') for job in jobs]
    require(len(set(names)) == len(names) and len({job['id'] for job in jobs}) == len(jobs)
            and set(names) <= expected and 'mkdocs / navigation' in names,
            'browser job roles are missing, duplicated or foreign')
    if run['run_attempt'] == 1:
        require(set(names) == expected, 'first browser attempt omitted an expected role')
    return next(job for job in jobs if job['name'] == 'mkdocs / navigation')


def producer(check: dict, run: dict, job: dict, head: str) -> None:
    require(type(run.get('check_suite_id')) is int and run['check_suite_id'] > 0
            and check.get('id') == job['id'] and check.get('name') == job['name']
            and check.get('head_sha') == head and check.get('status') == 'completed'
            and check.get('conclusion') == 'success' and check.get('app', {}).get('id') == 15368
            and check.get('check_suite', {}).get('id') == run['check_suite_id'],
            'check producer or suite differs from this execution')


def browser_receipt(value: dict, run: dict, head: str, checkout: str, *, expected_roles: set[str] | None = None) -> None:
    require(isinstance(value, dict) and value.get('status') == 'passed'
            and value.get('source_identity', {}).get('head') == checkout,
            'browser evidence is incomplete or belongs to another checkout')
    producer = value.get('producer_envelope', {})
    require(producer.get('source_head') == checkout and producer.get('workflow_run_id') == str(run['id']),
            'browser fixture producer differs from this execution')
    require(type(value.get('executed_cases')) is int and value['executed_cases'] > 0,
            'browser execution has no cases')
    for name in ('renderer_controls', 'persisted_native_reader', 'frontend_faults', 'publication_commands'):
        require(value.get(name, {}).get('status') == 'passed', 'browser control failed: ' + name)
    if run['run_attempt'] == 1:
        require(producer.get('workflow_attempt') == '1', 'browser producer belongs to a different attempt')
    else:
        recovery = value.get('workflow_input_admission', {})
        collector = recovery.get('collector', {})
        require(collector.get('run_id') == run['id'] and collector.get('attempt') == run['run_attempt']
                and collector.get('head') == head and collector.get('checkout_sha') == checkout,
                'browser recovery belongs to a different execution')
        roles = recovery.get('roles')
        require(isinstance(roles, dict) and expected_roles is not None and set(roles) == expected_roles,
                'browser recovery roles are incomplete')
