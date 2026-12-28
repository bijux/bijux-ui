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
WORKFLOW = '.github/workflows/mkdocs-candidate.yml'
GATE = '.github/workflows/mkdocs-unit.yml'
REVISION = re.compile(r'[a-f0-9]{40}')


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


def current(source: str, observe=read) -> dict:
    require(bool(REVISION.fullmatch(source)), 'source revision is invalid')
    repository = observe('')
    require(repository.get('id') == REPOSITORY_ID and repository.get('full_name') == REPOSITORY
            and repository.get('owner', {}).get('id') == OWNER_ID
            and repository.get('default_branch') == 'main', 'repository identity changed')
    reference = observe('git/ref/heads/main')
    require(reference.get('object', {}).get('type') == 'commit'
            and reference.get('object', {}).get('sha') == source, 'candidate is not current main')
    history = observe('actions/workflows/mkdocs-unit.yml/runs?head_sha=' + source + '&event=push&per_page=100')
    runs = history.get('workflow_runs')
    require(isinstance(runs, list) and type(history.get('total_count')) is int
            and 0 < history['total_count'] <= 100 and len(runs) == history['total_count'], 'MkDocs gate history is incomplete')
    require(all(isinstance(run, dict) and type(run.get('id')) is int and run['id'] > 0 for run in runs), 'gate run identity is invalid')
    require(all(run.get('head_sha') == source and run.get('head_branch') == 'main'
                and run.get('event') == 'push' and run.get('path') == GATE
                and run.get('repository', {}).get('id') == REPOSITORY_ID
                and type(run.get('run_attempt')) is int and run['run_attempt'] > 0 for run in runs),
            'MkDocs gate history contains another source or workflow')
    latest = max(runs, key=lambda run: run['id'])
    require(latest.get('status') == 'completed' and latest.get('conclusion') == 'success', 'latest current-main MkDocs gate did not pass')
    jobs = observe(f"actions/runs/{latest['id']}/attempts/{latest['run_attempt']}/jobs?per_page=100")
    population = jobs.get('jobs')
    require(type(jobs.get('total_count')) is int and jobs['total_count'] == 1
            and isinstance(population, list) and len(population) == 1, 'MkDocs physical job population is incomplete')
    job = population[0]
    require(isinstance(job, dict) and type(job.get('id')) is int and job['id'] > 0
            and job.get('name') == 'mkdocs-unit' and job.get('run_id') == latest['id']
            and job.get('head_sha') == source and job.get('status') == 'completed'
            and job.get('conclusion') == 'success', 'MkDocs physical job does not match the admitted run')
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
