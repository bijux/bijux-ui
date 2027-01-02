"""Admit only the current accepted source and its completed MkDocs gate."""
from __future__ import annotations

import json
import os
from pathlib import Path
import re
import subprocess

REPOSITORY = 'bijux/bijux-ui'
REPOSITORY_ID = 1494041149
OWNER_ID = 222414480
ACTIONS_APP_ID = 15368
WORKFLOW = '.github/workflows/mkdocs-candidate.yml'
GATE = '.github/workflows/mkdocs-unit.yml'
REVISION = re.compile(r'[a-f0-9]{40}')
REQUIRED_GATE_STEPS = (
    'Enforce MkDocs module boundaries',
    'Run npm audit --prefix v1/tests/bijux-docs',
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
)
CATALOGUE_ROLES = {f'catalogue / {group}' for group in ('source', 'renderer', 'typed-entrypoint', 'tracked-entrypoint')}


def require(condition: bool, message: str) -> None:
    if not condition:
        raise ValueError(message)


def native_attempt() -> tuple[int, int]:
    values = [os.environ.get(name, '') for name in ['GITHUB_RUN_ID', 'GITHUB_RUN_ATTEMPT']]
    require(all(re.fullmatch(r'[1-9][0-9]*', value) for value in values), 'native producer attempt is unavailable')
    return tuple(map(int, values))


def context(env: dict[str, str]) -> str:
    source = env.get('GITHUB_SHA', '')
    expected = {'GITHUB_REPOSITORY': REPOSITORY, 'GITHUB_REPOSITORY_ID': str(REPOSITORY_ID),
                'GITHUB_REPOSITORY_OWNER_ID': str(OWNER_ID), 'GITHUB_REF': 'refs/heads/main',
                'GITHUB_EVENT_NAME': 'workflow_dispatch', 'GITHUB_ACTOR': 'bijux',
                'GITHUB_ACTOR_ID': str(OWNER_ID), 'GITHUB_TRIGGERING_ACTOR': 'bijux',
                'GITHUB_API_URL': 'https://api.github.com', 'GITHUB_SERVER_URL': 'https://github.com',
                'GITHUB_WORKFLOW_REF': REPOSITORY + '/' + WORKFLOW + '@refs/heads/main',
                'GITHUB_WORKFLOW_SHA': source}
    require(bool(REVISION.fullmatch(source)), 'source revision is unavailable')
    require(all(env.get(key) == value for key, value in expected.items()), 'candidate execution context is not admitted')
    return source


def read(path: str) -> dict:
    endpoint = 'repos/' + REPOSITORY + ('/' + path if path else '')
    run = subprocess.run(['gh', 'api', '--hostname', 'github.com', endpoint],
                         capture_output=True, timeout=30, check=False)
    require(run.returncode == 0 and len(run.stdout) <= 8 * 1024 * 1024, 'GitHub metadata is unavailable')
    value = json.loads(run.stdout)
    require(isinstance(value, dict), 'GitHub metadata is not an object')
    return value


def gate_roles(jobs: dict, run: dict, source: str, original: list[dict] | dict | None = None) -> dict:
    expected = {'mkdocs-unit', 'mkdocs-package', 'mkdocs-quality', 'mkdocs-image', 'consumer-publication-proof'} | CATALOGUE_ROLES
    attempt = run.get('run_attempt')
    require(type(attempt) is int and 1 <= attempt <= 20, 'MkDocs attempt is invalid')

    def population(value: dict, number: int) -> list[dict]:
        require(isinstance(value, dict), 'MkDocs physical job population is incomplete')
        items = value.get('jobs')
        require(type(value.get('total_count')) is int and isinstance(items, list)
                and len(items) == value['total_count'] and 1 <= len(items) <= len(expected),
                'MkDocs physical job population is incomplete')
        require(all(isinstance(item, dict) and type(item.get('id')) is int and item['id'] > 0
                    and item.get('run_id') == run['id'] and item.get('head_sha') == source
                    and item.get('run_attempt') == number and item.get('status') == 'completed'
                    for item in items), 'MkDocs physical job identity differs')
        require(len({item['id'] for item in items}) == len(items)
                and len({item.get('name') for item in items}) == len(items)
                and {item.get('name') for item in items} <= expected, 'MkDocs physical job roles differ')
        return items

    current = population(jobs, attempt)
    history = []
    if len(current) < len(expected):
        history = [original] if isinstance(original, dict) else original
        require(attempt > 1 and isinstance(history, list) and len(history) == attempt - 1,
                'MkDocs previous attempts are unavailable')
    selected = {}
    identities = set()
    for number, value in enumerate([*history, jobs], start=1 if history else attempt):
        for item in population(value, number):
            require(item['id'] not in identities, 'MkDocs physical job identity is duplicated across attempts')
            identities.add(item['id'])
            selected[item['name']] = item
    require(set(selected) == expected, 'MkDocs physical job roles differ')
    return selected


def gate_job(jobs: dict, run: dict, source: str, original: dict | None = None) -> dict:
    roles = gate_roles(jobs, run, source, original)
    job = roles['mkdocs-unit']
    require(job.get('conclusion') == 'success', 'MkDocs physical job did not pass')
    dispatch = roles['consumer-publication-proof']
    require(dispatch.get('conclusion') == 'skipped' and dispatch.get('steps') == [],
            'consumer dispatch role is not excluded from release qualification')
    package = roles['mkdocs-package']
    require(package.get('conclusion') == 'success' and isinstance(package.get('steps'), list),
            'installed package physical job did not pass')
    for step_name in ('Build and verify installed MkDocs package', 'Retain installed consumer receipts'):
        matches = [step for step in package['steps'] if step.get('name') == step_name]
        require(len(matches) == 1 and matches[0].get('status') == 'completed'
                and matches[0].get('conclusion') == 'success',
                'installed package work did not execute: ' + step_name)
    image = roles['mkdocs-image']
    require(image.get('conclusion') == 'success' and isinstance(image.get('steps'), list),
            'MkDocs image physical job did not pass')
    image_steps = [step for step in image['steps'] if step.get('name') == 'Build and verify MkDocs runtime image']
    require(len(image_steps) == 1 and image_steps[0].get('status') == 'completed'
            and image_steps[0].get('conclusion') == 'success', 'MkDocs image work did not execute')
    quality = roles['mkdocs-quality']
    require(quality.get('conclusion') == 'success' and isinstance(quality.get('steps'), list),
            'MkDocs quality physical job did not pass')
    for step_name in ('Install pinned MkDocs quality tools', 'Run MkDocs quality checks'):
        matches = [step for step in quality['steps'] if step.get('name') == step_name]
        require(len(matches) == 1 and matches[0].get('status') == 'completed'
                and matches[0].get('conclusion') == 'success',
                'MkDocs quality work did not execute: ' + step_name)
    for name in CATALOGUE_ROLES:
        shard = roles[name]
        require(shard.get('conclusion') == 'success' and isinstance(shard.get('steps'), list),
                'catalogue physical shard did not pass: ' + name)
        for step_name in ('Qualify catalogue group', 'Retain catalogue group evidence'):
            matches = [step for step in shard['steps'] if step.get('name') == step_name]
            require(len(matches) == 1 and matches[0].get('status') == 'completed'
                    and matches[0].get('conclusion') == 'success',
                    'catalogue shard work did not execute: ' + name + ' / ' + step_name)
    steps = job.get('steps')
    require(isinstance(steps, list) and all(isinstance(step, dict) for step in steps), 'MkDocs steps are unavailable')
    for name in REQUIRED_GATE_STEPS:
        matches = [step for step in steps if step.get('name') == name]
        require(len(matches) == 1 and matches[0].get('status') == 'completed'
                and matches[0].get('conclusion') == 'success', 'required MkDocs work did not execute: ' + name)
    return job


def gate_producer(check: dict, run: dict, job: dict, source: str) -> None:
    require(type(run.get('check_suite_id')) is int and run['check_suite_id'] > 0
            and check.get('id') == job['id'] and check.get('name') == job['name']
            and check.get('head_sha') == source and check.get('status') == 'completed'
            and check.get('conclusion') == 'success' and check.get('app', {}).get('id') == ACTIONS_APP_ID
            and check.get('check_suite', {}).get('id') == run['check_suite_id'],
            'MkDocs check producer or suite does not match the admitted run')


def consumer_dispatch(jobs: dict, run: dict, source: str, history: list[dict] | None = None) -> bool:
    attempt = run.get('run_attempt')
    require(type(attempt) is int and 1 <= attempt <= 20, 'consumer dispatch attempt is invalid')
    current = jobs.get('jobs') if isinstance(jobs, dict) else None
    require(isinstance(current, list) and type(jobs.get('total_count')) is int
            and jobs['total_count'] == len(current), 'consumer dispatch job population is incomplete')
    units = [item for item in current if isinstance(item, dict) and item.get('name') == 'mkdocs-unit']
    require(len(units) <= 1, 'consumer dispatch unit role is duplicated')
    if units and units[0].get('conclusion') != 'skipped':
        return False
    prior = history or []
    if len(current) < 3:
        require(attempt > 1 and len(prior) == attempt - 1, 'consumer dispatch history is unavailable')
    elif not units:
        require(attempt > 1 and len(prior) == attempt - 1, 'consumer dispatch history is unavailable')
    selected = {}
    identities = set()
    for number, population in enumerate([*prior, jobs], start=1 if prior else attempt):
        require(isinstance(population, dict) and isinstance(population.get('jobs'), list)
                and type(population.get('total_count')) is int
                and population['total_count'] == len(population['jobs'])
                and 1 <= len(population['jobs']) <= 9, 'consumer dispatch job population is incomplete')
        items = population['jobs']
        require(all(isinstance(item, dict) and type(item.get('id')) is int and item['id'] > 0
                    and item.get('run_id') == run['id'] and item.get('run_attempt') == number
                    and item.get('head_sha') == source and item.get('status') == 'completed'
                    and isinstance(item.get('name'), str) for item in items),
                'consumer dispatch job identity differs')
        require(len({item['name'] for item in items}) == len(items), 'consumer dispatch roles are duplicated')
        for item in items:
            require(item['id'] not in identities, 'consumer dispatch physical job is duplicated')
            identities.add(item['id']); selected[item['name']] = item
    require('mkdocs-unit' in selected, 'consumer dispatch unit role is missing')
    if selected['mkdocs-unit'].get('conclusion') != 'skipped':
        return False
    require(set(selected) in ({'mkdocs-unit', 'mkdocs-package', 'mkdocs-quality', 'mkdocs-image', 'consumer-publication-proof', 'catalogue'},
                              {'mkdocs-unit', 'mkdocs-package', 'mkdocs-quality', 'mkdocs-image', 'consumer-publication-proof'} | CATALOGUE_ROLES),
            'consumer dispatch roles differ')
    require(all(item.get('conclusion') == 'skipped' and item.get('steps') == []
                for name, item in selected.items() if name != 'consumer-publication-proof'),
            'consumer dispatch executed a release role')
    require(selected['consumer-publication-proof'].get('conclusion') in ('success', 'failure', 'cancelled'),
            'consumer dispatch outcome is unavailable')
    return True


def current(source: str, observe=read) -> dict:
    require(bool(REVISION.fullmatch(source)), 'source revision is invalid')
    repository = observe('')
    require(repository.get('id') == REPOSITORY_ID and repository.get('full_name') == REPOSITORY
            and repository.get('owner', {}).get('id') == OWNER_ID
            and repository.get('default_branch') == 'main', 'repository identity changed')
    reference = observe('git/ref/heads/main')
    require(reference.get('object', {}).get('type') == 'commit'
            and reference.get('object', {}).get('sha') == source, 'candidate is not current main')
    runs = []
    for event in ('push', 'workflow_dispatch'):
        history = observe('actions/workflows/mkdocs-unit.yml/runs?head_sha=' + source + '&event=' + event + '&per_page=100')
        population = history.get('workflow_runs')
        require(isinstance(population, list) and type(history.get('total_count')) is int
                and 0 <= history['total_count'] <= 100 and len(population) == history['total_count'],
                'MkDocs gate history is incomplete')
        require(all(isinstance(run, dict) and type(run.get('id')) is int and run['id'] > 0
                    and run.get('head_sha') == source and isinstance(run.get('head_branch'), str)
                    and run.get('event') == event and run.get('path') == GATE
                    and run.get('repository', {}).get('id') == REPOSITORY_ID
                    and type(run.get('run_attempt')) is int and run['run_attempt'] > 0 for run in population),
                'MkDocs gate history contains another source or workflow')
        runs.extend(run for run in population if run['head_branch'] == 'main')
    require(bool(runs) and len({run['id'] for run in runs}) == len(runs), 'MkDocs gate history is empty or duplicated')
    def capture(run):
        jobs = observe(f"actions/runs/{run['id']}/attempts/{run['run_attempt']}/jobs?per_page=100")
        require(type(run.get('run_attempt')) is int and 1 <= run['run_attempt'] <= 20, 'MkDocs attempt is invalid')
        names = {item.get('name') for item in jobs.get('jobs', []) if isinstance(item, dict)}
        complete_consumer = names == {'mkdocs-unit', 'mkdocs-package', 'mkdocs-quality', 'mkdocs-image', 'consumer-publication-proof', 'catalogue'}
        original = ([observe(f"actions/runs/{run['id']}/attempts/{number}/jobs?per_page=100")
                     for number in range(1, run['run_attempt'])]
                    if run['run_attempt'] > 1 and jobs.get('total_count', 0) < 9 and not complete_consumer else None)
        return jobs, original

    latest = None
    for run in sorted(runs, key=lambda item: item['id'], reverse=True):
        if run['event'] == 'workflow_dispatch':
            dispatch_jobs, dispatch_history = capture(run)
            if consumer_dispatch(dispatch_jobs, run, source, dispatch_history):
                continue
        latest = run
        break
    require(latest is not None, 'no current-source release qualification exists')
    if latest['event'] == 'workflow_dispatch':
        require(latest.get('actor', {}).get('id') == OWNER_ID
                and latest.get('triggering_actor', {}).get('id') == OWNER_ID,
                'full-source qualification was not requested by the owner')
    require(latest.get('status') == 'completed' and latest.get('conclusion') == 'success', 'latest current-main MkDocs gate did not pass')
    jobs, original = capture(latest)
    job = gate_job(jobs, latest, source, original)
    gate_producer(observe(f"check-runs/{job['id']}"), latest, job, source)
    # Read the mutable default reference again after the full gate census.
    final = observe('git/ref/heads/main').get('object', {})
    require(final.get('type') == 'commit' and final.get('sha') == source, 'main changed during admission')
    return {'schema': 1, 'line': 'mkdocs', 'source': source, 'gate_event': latest['event'], 'gate_run': latest['id'],
            'gate_attempt': latest['run_attempt'], 'gate_job': job['id']}


def checkout(source: str, root: Path) -> None:
    require(not any(path.is_symlink() for path in [root, *root.parents])
            and (root / '.git').is_dir() and not (root / '.git').is_symlink(), 'candidate requires a physical Git checkout')
    env = {key: value for key, value in os.environ.items() if not key.startswith('GIT_')}
    env.update(GIT_OPTIONAL_LOCKS='0', GIT_NO_REPLACE_OBJECTS='1', GIT_CONFIG_NOSYSTEM='1', GIT_CONFIG_GLOBAL=os.devnull)
    def git(*args: str) -> str:
        result = subprocess.run(['git', '-c', 'core.fsmonitor=false', '-C', str(root), *args],
                                env=env, capture_output=True, text=True, timeout=30, check=False)
        require(result.returncode == 0, 'candidate Git identity is unavailable')
        return result.stdout.strip()
    require(git('rev-parse', '--show-toplevel') == str(root.resolve()) and git('rev-parse', 'HEAD') == source,
            'candidate checkout differs from the admitted source')
    require(git('remote', 'get-url', 'origin') in ['https://github.com/bijux/bijux-ui', 'https://github.com/bijux/bijux-ui.git',
                                                'git@github.com:bijux/bijux-ui.git'], 'candidate origin is not official')
    require(not git('status', '--porcelain', '--untracked-files=all'), 'candidate checkout is modified')


def main() -> None:
    source = context(dict(os.environ))
    checkout(source, Path.cwd())
    print(json.dumps(current(source), sort_keys=True))


if __name__ == '__main__':
    main()
