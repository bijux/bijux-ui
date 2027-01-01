"""Run the same bounded MkDocs quality checks locally and in CI."""
from __future__ import annotations

import argparse
from collections import Counter
from datetime import date
import json
import os
from pathlib import Path
import subprocess

ROOT = Path(__file__).resolve().parents[3]
QUALITY = Path(__file__).resolve().parent


def reconcile_ruff(findings: list[dict], policy: dict, today: date | None = None) -> None:
    if not isinstance(policy, dict) or set(policy) != {'schema', 'exceptions'} or type(policy['schema']) is not int or policy['schema'] != 1 or not isinstance(policy['exceptions'], list):
        raise ValueError('invalid Ruff exception policy')
    expected: Counter = Counter()
    for row in policy['exceptions']:
        fields = {'path', 'code', 'source', 'message', 'owner', 'reason', 'remove_when', 'review_by'}
        if (not isinstance(row, dict) or set(row) != fields or row['owner'] != 'bijux-ui'
                or any(not isinstance(row[key], str) or not row[key].strip() for key in fields)):
            raise ValueError('incomplete Ruff exception')
        if date.fromisoformat(row['review_by']) < (today or date.today()):
            raise ValueError('expired Ruff exception: ' + row['path'])
        expected[(row['path'], row['code'], row['source'], row['message'])] += 1
    observed: Counter = Counter()
    for item in findings:
        path = Path(item['filename']).resolve()
        try:
            relative = path.relative_to(ROOT).as_posix()
            line = path.read_text().splitlines()[item['location']['row'] - 1].strip()
            observed[(relative, item['code'], line, item['message'])] += 1
        except (KeyError, IndexError, TypeError, ValueError, OSError) as error:
            raise ValueError('Ruff returned an invalid finding') from error
    if observed != expected:
        raise ValueError('Ruff findings differ from reviewed exceptions; new: '
                         + repr(list((observed - expected).elements())) + '; resolved: '
                         + repr(list((expected - observed).elements())))


def run(arguments: list[str], *, env: dict[str, str] | None = None, expected_failure: bool = False) -> subprocess.CompletedProcess:
    result = subprocess.run(arguments, cwd=ROOT, env=env, capture_output=True, text=True)
    expected_code = 1 if expected_failure else 0
    if result.returncode != expected_code:
        raise RuntimeError('quality command had an unexpected result: ' + ' '.join(arguments)
                           + '\n' + result.stdout + result.stderr)
    return result


def check(tools: Path) -> None:
    ruff = tools / 'python/bin/ruff'
    mypy = tools / 'python/bin/mypy'
    eslint = tools / 'javascript/node_modules/.bin/eslint'
    config = tools / 'javascript/eslint.config.mjs'
    actionlint = tools / 'actionlint'
    for path in (ruff, mypy, eslint, config, actionlint):
        if not path.is_file():
            raise ValueError('quality tool is unavailable: ' + str(path))
    result = subprocess.run([str(ruff), 'check', '--no-respect-gitignore', '--select', 'F,E9', '--output-format', 'json',
                             'v1/tooling', 'v1/shared/bijux-docs', 'v1/tests/source'], cwd=ROOT, capture_output=True, text=True)
    if result.returncode not in (0, 1):
        raise RuntimeError('Ruff failed: ' + result.stderr)
    reconcile_ruff(json.loads(result.stdout), json.loads((QUALITY / 'ruff-exceptions.json').read_text()))
    env = dict(os.environ, MYPYPATH=os.pathsep.join(str(ROOT / path) for path in (
        'v1/shared/bijux-docs/tooling/configuration', 'v1/shared/bijux-docs/tooling/verification', 'v1/tooling/quality')))
    run([str(mypy), '--cache-dir', str(tools / 'mypy-cache'), '-m', 'shell_contract', '-m', 'shell_resources',
         '-m', 'artifact_receipt', '-m', 'module_boundaries', '-m', 'check', '-m', 'setup'], env=env)
    scripts = sorted((ROOT / 'v1/shared/bijux-docs/scripts').glob('*.js')) + sorted((ROOT / 'v1/shared/bijux-docs/tooling/material').glob('*.js'))
    workflows = sorted((ROOT / '.github/workflows').glob('*.yml'))
    if not scripts or not workflows:
        raise ValueError('reader scripts or workflow inputs are unavailable')
    run([str(eslint), '--no-ignore', '--config', str(config), *map(str, scripts)])
    run([str(actionlint), '-no-color', '-shellcheck=', '-pyflakes=', *map(str, workflows)])
    samples = tools / 'negative-controls'
    samples.mkdir(exist_ok=True)
    python = samples / 'unused.py'; python.write_text('import unused_quality_fixture\n')
    javascript = samples / 'undefined.js'; javascript.write_text('missingQualityFixture();\n')
    workflow = samples / 'invalid.yml'; workflow.write_text('name: invalid\non: push\njobs:\n  bad:\n    runs-on: ubuntu-latest\n    invalid-key: true\n')
    controls = [
        ([str(ruff), 'check', '--select', 'F401', str(python)], 'F401'),
        ([str(mypy), '--cache-dir', str(tools / 'mypy-cache'), '-c',
          'from artifact_receipt import manifest; manifest({"index.html": 7}, "config", {})'], 'dict-item'),
        ([str(eslint), '--no-ignore', '--config', str(config), str(javascript)], 'no-undef'),
        ([str(actionlint), '-no-color', '-shellcheck=', '-pyflakes=', str(workflow)], 'invalid-key'),
    ]
    for command, diagnostic in controls:
        result = run(command, env=env, expected_failure=True)
        if diagnostic not in result.stdout + result.stderr:
            raise RuntimeError('negative control did not report the expected diagnostic: ' + diagnostic)
    print('MkDocs quality checks and negative controls passed')


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--tools', type=Path, default=ROOT / 'artifacts/v1/quality')
    args = parser.parse_args()
    check(args.tools.resolve())


if __name__ == '__main__':
    main()
