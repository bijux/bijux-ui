"""Observe current GitHub Actions evidence without granting publication authority."""
from __future__ import annotations

import importlib.util
import io
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time
import zipfile

from tooling.verification import required
from v1.tooling.distribution import admission

ROOT = Path(__file__).resolve().parents[2]
REPOSITORY = 'bijux/bijux-ui'
BROWSER = '.github/workflows/mkdocs-browser.yml'
UNIT = '.github/workflows/mkdocs-unit.yml'
VERIFY = '.github/workflows/verify.yml'
REVISION = re.compile(r'[a-f0-9]{40}')


def api(path: str, *, binary: bool = False):
    try:
        result = subprocess.run(['gh', 'api', '--hostname', 'github.com', 'repos/' + REPOSITORY + '/' + path],
                                capture_output=True, timeout=60, check=False)
    except subprocess.TimeoutExpired as error:
        raise required.Pending('GitHub Actions metadata request timed out') from error
    if result.returncode != 0:
        diagnostic = result.stderr.decode('utf-8', errors='replace')
        if re.search(r'HTTP (?:429|5\d\d)', diagnostic) or 'timeout' in diagnostic.lower():
            raise required.Pending('GitHub Actions metadata is temporarily unavailable')
        raise ValueError('GitHub Actions metadata could not be read with the current permissions')
    if binary:
        required.require(len(result.stdout) <= 16 * 1024 * 1024, 'browser evidence archive is too large')
        return result.stdout
    required.require(len(result.stdout) <= 16 * 1024 * 1024, 'GitHub Actions metadata is too large')
    value = json.loads(result.stdout)
    required.require(isinstance(value, dict), 'GitHub Actions metadata is malformed')
    return value


def role_registry() -> dict:
    source = ROOT / 'v1/tests/bijux-docs/execution/workflow_collection.py'
    spec = importlib.util.spec_from_file_location('bijux_required_browser_roles', source)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.registry()


def matching(api_read, file: str, head: str, branch: str, event: str, head_repository: int) -> dict:
    history = api_read(f'actions/workflows/{file}/runs?head_sha={head}&event={event}&per_page=100')
    return required.selected_run(history, head, branch, event, '.github/workflows/' + file, head_repository)


def jobs(api_read, run: dict) -> dict:
    return api_read(f"actions/runs/{run['id']}/attempts/{run['run_attempt']}/jobs?per_page=100")


def check(api_read, run: dict, job: dict, head: str) -> None:
    required.producer(api_read(f"check-runs/{job['id']}"), run, job, head)


def browser_population(api_read, run: dict) -> dict:
    try:
        return jobs(api_read, run)
    except required.Pending:
        if run['run_attempt'] == 1:
            raise
        suite = api_read(f"check-suites/{run['check_suite_id']}/check-runs?per_page=100")
        checks = suite.get('check_runs')
        required.require(type(suite.get('total_count')) is int and isinstance(checks, list)
                         and suite['total_count'] == len(checks) <= 100,
                         'browser check suite is incomplete')
        matches = [item for item in checks if isinstance(item, dict) and item.get('name') == 'mkdocs / navigation']
        required.require(len(matches) == 1 and type(matches[0].get('id')) is int,
                         'browser recovery check is missing or duplicated')
        job = api_read(f"actions/jobs/{matches[0]['id']}")
        return {'total_count': 1, 'jobs': [job]}


def browser_artifact(api_read, api_bytes, run: dict, checkout: str) -> dict:
    artifacts = []
    total = None
    for page in range(1, 5):
        result = api_read(f"actions/runs/{run['id']}/artifacts?per_page=100&page={page}")
        count = result.get('total_count')
        items = result.get('artifacts')
        required.require(type(count) is int and 0 <= count <= 400 and isinstance(items, list),
                         'browser artifact inventory is invalid')
        if total is None:
            total = count
        required.require(total == count, 'browser artifact inventory changed during observation')
        artifacts.extend(items)
        if len(artifacts) >= total:
            break
    required.require(total is not None and len(artifacts) == total, 'browser artifact inventory is incomplete')
    name = f"docs-navigation-complete-{checkout}-{run['run_attempt']}"
    matches = [item for item in artifacts if isinstance(item, dict) and item.get('name') == name]
    required.require(len(matches) == 1 and type(matches[0].get('id')) is int and matches[0]['id'] > 0
                     and matches[0].get('expired') is False and type(matches[0].get('size_in_bytes')) is int
                     and 0 < matches[0]['size_in_bytes'] <= 16 * 1024 * 1024,
                     'browser qualification artifact is missing, expired or duplicated')
    archive = api_bytes(f"actions/artifacts/{matches[0]['id']}/zip")
    with zipfile.ZipFile(io.BytesIO(archive)) as zipped:
        entries = zipped.infolist()
        required.require(len(entries) == 1 and entries[0].filename == 'navigation-qualification.json'
                         and not entries[0].is_dir() and 0 < entries[0].file_size <= 64 * 1024 * 1024,
                         'browser qualification archive has unexpected contents')
        value = json.loads(zipped.read(entries[0]))
    required.require(isinstance(value, dict), 'browser qualification is malformed')
    return value


def evaluate(api_read, api_bytes, context: dict, plan: dict, node_outcome: str) -> dict:
    head, checkout = context['head'], context['checkout']
    branch, event, repository_id = context['branch'], context['event'], context['head_repository']
    required.require(context['repository'] == REPOSITORY and event in ('pull_request', 'push')
                     and bool(REVISION.fullmatch(head)) and bool(REVISION.fullmatch(checkout))
                     and bool(branch) and type(repository_id) is int and repository_id > 0,
                     'required verification context is invalid')
    required.require(plan.get('head') == head and type(plan.get('node')) is bool and type(plan.get('mkdocs')) is bool,
                     'independently recomputed workload plan is invalid')
    required.node_verdict(node_outcome)
    current = api_read(f"actions/runs/{context['run_id']}")
    required.require(type(context['attempt']) is int and context['attempt'] > 0
                     and current.get('id') == context['run_id'] and current.get('run_attempt') == context['attempt']
                     and current.get('head_sha') == head and current.get('head_branch') == branch
                     and current.get('event') == event and current.get('path') == VERIFY
                     and current.get('repository', {}).get('id') == 1494041149
                     and current.get('head_repository', {}).get('id') == repository_id,
                     'required verification run identity differs')
    evidence = {'schema': 1, 'head': head, 'checkout': checkout, 'node': plan['node'], 'mkdocs': plan['mkdocs']}
    if event == 'pull_request':
        integration = required.integration_job(jobs(api_read, current), current, head)
        check(api_read, current, integration, head)
        evidence['integration_job'] = integration['id']
    if plan['mkdocs']:
        unit = matching(api_read, 'mkdocs-unit.yml', head, branch, event, repository_id)
        unit_job = admission.gate_job(jobs(api_read, unit), unit, head)
        admission.gate_producer(api_read(f"check-runs/{unit_job['id']}"), unit, unit_job, head)
        browser = matching(api_read, 'mkdocs-browser.yml', head, branch, event, repository_id)
        roles = role_registry()
        names = {entry['job_name'] for entry in roles.values()} | {'mkdocs / browser plan', 'mkdocs / navigation'}
        required.require(len(names) == len(roles) + 2, 'browser role declarations overlap')
        aggregate = required.browser_job(browser_population(api_read, browser), browser, head, names)
        check(api_read, browser, aggregate, head)
        receipt = browser_artifact(api_read, api_bytes, browser, checkout)
        required.browser_receipt(receipt, browser, head, checkout, expected_roles=set(roles))
        for observed, filename in ((unit, 'mkdocs-unit.yml'), (browser, 'mkdocs-browser.yml')):
            latest = matching(api_read, filename, head, branch, event, repository_id)
            required.require(latest['id'] == observed['id'] and latest['run_attempt'] == observed['run_attempt'],
                             'workflow attempt changed during observation')
        evidence.update(unit_run=unit['id'], unit_attempt=unit['run_attempt'],
                        browser_run=browser['id'], browser_attempt=browser['run_attempt'])
    return evidence


def main() -> int:
    env = os.environ
    context = {'head': env.get('BIJUX_UI_HEAD_SHA', ''), 'checkout': env.get('BIJUX_UI_EVENT_SHA', ''),
               'branch': env.get('BIJUX_UI_HEAD_BRANCH', ''), 'event': env.get('GITHUB_EVENT_NAME', ''),
               'repository': env.get('GITHUB_REPOSITORY', ''),
               'head_repository': int(env.get('BIJUX_UI_HEAD_REPOSITORY_ID', '0')),
               'run_id': int(env.get('GITHUB_RUN_ID', '0')), 'attempt': int(env.get('GITHUB_RUN_ATTEMPT', '0'))}
    plan = json.loads((ROOT / 'artifacts/verification/required.json').read_text())
    deadline = time.monotonic() + 25 * 60
    while True:
        try:
            result = evaluate(api, lambda path: api(path, binary=True), context, plan, env.get('BIJUX_NODE_RESULT', ''))
            break
        except required.Pending as error:
            if time.monotonic() >= deadline:
                raise ValueError('required evidence did not become available before the deadline') from error
            print(str(error), flush=True)
            time.sleep(15)
    output = ROOT / 'artifacts/verification/required-evidence.json'
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(result, indent=2) + '\n')
    print(json.dumps(result, sort_keys=True))
    return 0


if __name__ == '__main__':
    sys.exit(main())
