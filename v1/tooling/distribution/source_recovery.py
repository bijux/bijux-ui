"""Verify an independently installed, reviewed source renderer for first-release recovery."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess

from . import contracts, package
from .admission import native_attempt, require
from v1.tooling.verify_source import verify_retained


def policy() -> dict:
    value, _ = contracts.document(contracts.ROOT / 'distribution/first-release-source.json')
    require(isinstance(value, dict) and set(value) == {'schema', 'line', 'repository', 'revision'}
            and type(value['schema']) is int and value['schema'] == 1 and value['line'] == 'mkdocs'
            and value['repository'] == 'https://github.com/bijux/bijux-ui'
            and isinstance(value['revision'], str) and len(value['revision']) == 40
            and all(char in '0123456789abcdef' for char in value['revision']), 'source recovery policy is invalid')
    return value


def capture(checkout: Path) -> dict:
    selected = policy()
    checkout = checkout.absolute()
    require(not any(path.is_symlink() for path in (checkout, *checkout.parents)), 'source recovery checkout is linked')
    environment = {key: value for key, value in os.environ.items() if not key.startswith('GIT_')}
    environment.update(GIT_CONFIG_NOSYSTEM='1', GIT_CONFIG_GLOBAL=os.devnull, GIT_NO_REPLACE_OBJECTS='1',
                       GIT_OPTIONAL_LOCKS='0', GIT_NO_LAZY_FETCH='1')
    def clean() -> None:
        result = subprocess.run(['git', '-c', 'core.fsmonitor=false', '-C', str(checkout), 'status', '--porcelain=v1',
                                 '--untracked-files=all'], env=environment, capture_output=True, text=True, timeout=30, check=False)
        require(result.returncode == 0 and not result.stdout, 'source recovery checkout is not clean')
    clean()
    verification = verify_retained(checkout / 'v1/shared/bijux-docs', checkout, selected['revision'])
    runs = list((checkout / 'artifacts/v1/package-consumer').glob('run.*'))
    require(len(runs) == 1 and runs[0].is_dir() and not runs[0].is_symlink(), 'source recovery consumer is unavailable')
    root = runs[0]
    wheels = list((root / 'wheel').glob('bijux_mkdocs-*.whl'))
    require(len(wheels) == 1 and wheels[0].is_file() and not wheels[0].is_symlink(), 'source recovery wheel is unavailable')
    python = root / 'python/bin/python'
    require(python.is_file(), 'source recovery Python environment is unavailable')
    imported = subprocess.run([str(python), '-c', 'from pathlib import Path; import bijux_mkdocs; print(Path(bijux_mkdocs.__file__).resolve().parent)'],
                              cwd=root, capture_output=True, text=True, check=True,
                              env={key: value for key, value in os.environ.items() if key not in {'PYTHONPATH', 'PYTHONHOME'}})
    installed = Path(imported.stdout.strip())
    require(installed.is_relative_to(root / 'python'), 'source recovery resolved another installation')
    package.verify_install(wheels[0], installed)
    receipts = {}
    for name in ('root', 'nested'):
        site = root / name
        receipt_path = site / 'receipt.json'
        data = receipt_path.read_bytes()
        require(0 < len(data) <= 16 * 1024 * 1024, 'source recovery receipt is unavailable')
        receipt = json.loads(data)
        require(receipt.get('schema') == 1 and receipt.get('line') == 'mkdocs'
                and receipt.get('source', {}).get('repository') == selected['repository']
                and isinstance(receipt.get('output'), dict) and 'index.html' in receipt['output'],
                'source recovery receipt is incomplete')
        command = [str(python), '-m', 'bijux_mkdocs.consumer', '--input', str(site / 'input'),
                   '--output', str(site / 'output'), '--scratch', str(site / 'scratch'), '--check', str(receipt_path)]
        subprocess.run(command, cwd=site, check=True, capture_output=True, timeout=180,
                       env={key: value for key, value in os.environ.items() if key not in {'PYTHONPATH', 'PYTHONHOME'}})
        receipts[name] = hashlib.sha256(data).hexdigest()
    clean()
    run, attempt = native_attempt()
    return {'schema': 1, 'line': 'mkdocs', 'kind': 'source', 'validation': 'passed',
            'source': selected['revision'], 'run': run, 'attempt': attempt,
            'source_files': verification['files'], 'wheel_sha256': hashlib.sha256(wheels[0].read_bytes()).hexdigest(),
            'receipts': receipts}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--checkout', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    destination = args.output.absolute()
    require(destination.is_relative_to(contracts.ROOT.parent / 'artifacts')
            and not any(path.is_symlink() for path in (destination, *destination.parents)), 'recovery output must be owned')
    result = capture(args.checkout)
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_text(json.dumps(result, sort_keys=True) + '\n')
    print(json.dumps(result, sort_keys=True))


if __name__ == '__main__':
    main()
