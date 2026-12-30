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
    'Run npm audit --prefix v1/tests/bijux-docs',
    'Run npm audit --prefix v1/shared/bijux-docs/tooling/diagrams',
    'Run npm ci --prefix v1/tests/bijux-docs',
    'Run node --test v1/tests/bijux-docs/unit/*.test.{js,cjs}',
    'Run python -m venv --without-pip "$GITHUB_WORKSPACE/artifacts/v1/mkdocs-python"',
    'Run python -B v1/tests/source/generated_suite.py',
    'Retain generated test inventory',
    'Install pinned diagram build dependencies',
    'Run python -B v1/tests/source/generated_suite.py --source',
    'Retain source test inventory',
    'Run bash v1/tests/source/development_clean_checkout.sh',
    'Retain clean-checkout evidence',
    'Qualify catalogue controls',
    'Retain catalogue evidence',
    'Run bash v1/tests/source/native_publication_installer.sh',
    'Run set -eu',
    'Reconcile current engine execution',
)


def require(condition: bool, message: str) -> None:
    if not condition:
        raise ValueError(message)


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


def gate_roles(jobs: dict, run: dict, source: str, original: dict | None = None) -> dict:
    population = jobs.get('jobs')
    require(type(jobs.get('total_count')) is int and isinstance(population, list)
            and len(population) == jobs['total_count'] and 1 <= len(population) <= 2,
            'MkDocs physical job population is incomplete')
    require(all(isinstance(item, dict) and type(item.get('id')) is int and item['id'] > 0
                and item.get('run_id') == run['id'] and item.get('head_sha') == source
                and item.get('run_attempt') == run['run_attempt']
                and item.get('status') == 'completed' for item in population), 'MkDocs physical job identity differs')
    expected = {'mkdocs-unit', 'consumer-publication-proof'}
    require(len({item['id'] for item in population}) == len(population)
            and len({item.get('name') for item in population}) == len(population)
            and {item.get('name') for item in population} <= expected, 'MkDocs physical job roles differ')
    if len(population) == 1:
        require(run['run_attempt'] > 1 and isinstance(original, dict), 'MkDocs original skipped role is unavailable')
        previous = original.get('jobs')
        require(type(original.get('total_count')) is int and original['total_count'] == 2
                and isinstance(previous, list) and len(previous) == 2, 'MkDocs original job population is incomplete')
        missing = expected - {population[0]['name']}
        matches = [item for item in previous if isinstance(item, dict) and item.get('name') in missing]
        require(len(matches) == 1 and type(matches[0].get('id')) is int and matches[0]['id'] > 0
                and matches[0].get('run_id') == run['id'] and matches[0].get('run_attempt') == 1
                and matches[0].get('head_sha') == source and matches[0].get('status') == 'completed'
                and matches[0].get('conclusion') == 'skipped' and matches[0].get('steps') == [],
                'MkDocs original exclusion is not a skipped role')
        population = [*population, matches[0]]
    require(len({item['id'] for item in population}) == 2
            and {item.get('name') for item in population} == expected,
            'MkDocs physical job roles differ')
    return {item['name']: item for item in population}


def gate_job(jobs: dict, run: dict, source: str, original: dict | None = None) -> dict:
    roles = gate_roles(jobs, run, source, original)
    job = roles['mkdocs-unit']
    require(job.get('conclusion') == 'success', 'MkDocs physical job did not pass')
    dispatch = roles['consumer-publication-proof']
    require(dispatch.get('conclusion') == 'skipped' and dispatch.get('steps') == [],
            'consumer dispatch role is not excluded from release qualification')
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
        original = (observe(f"actions/runs/{run['id']}/attempts/1/jobs?per_page=100")
                    if run['run_attempt'] > 1 and jobs.get('total_count') == 1 else None)
        return jobs, original

    latest = None
    for run in sorted(runs, key=lambda item: item['id'], reverse=True):
        if run['event'] == 'workflow_dispatch':
            dispatch_jobs, original = capture(run)
            roles = gate_roles(dispatch_jobs, run, source, original)
            if roles['mkdocs-unit'].get('conclusion') == 'skipped' and roles['mkdocs-unit'].get('steps') == []:
                require(roles['consumer-publication-proof'].get('conclusion') in ('success', 'failure', 'cancelled'),
                        'consumer dispatch outcome is unavailable')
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
    return {'schema': 1, 'line': 'mkdocs', 'source': source, 'gate_run': latest['id'],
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
