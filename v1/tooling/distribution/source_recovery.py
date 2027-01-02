"""Verify an independently installed, reviewed source renderer for first-release recovery."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess

from . import contracts, gnss_consumer, package
from .admission import native_attempt, require
from v1.tooling.verify_source import verify_retained


def failure_detail(result: subprocess.CompletedProcess) -> str:
    stdout = result.stdout[-4096:].decode(errors='replace') if isinstance(result.stdout, bytes) else ''
    stderr = result.stderr[-4096:].decode(errors='replace') if isinstance(result.stderr, bytes) else ''
    return f'exit {result.returncode}; stdout: {stdout}; stderr: {stderr}'


def policy() -> dict:
    value, _ = contracts.document(contracts.ROOT / 'distribution/first-release-source.json')
    require(isinstance(value, dict) and set(value) == {'schema', 'line', 'repository', 'revision'}
            and type(value['schema']) is int and value['schema'] == 1 and value['line'] == 'mkdocs'
            and value['repository'] == 'https://github.com/bijux/bijux-ui'
            and isinstance(value['revision'], str) and len(value['revision']) == 40
            and all(char in '0123456789abcdef' for char in value['revision']), 'source recovery policy is invalid')
    return value


def capture(checkout: Path, gnss: Path | None = None) -> dict:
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
    runs = [path for path in (checkout / 'artifacts/v1/package-consumer').glob('run.*')
            if (path / 'root/receipt.json').is_file() and (path / 'nested/receipt.json').is_file()]
    require(len(runs) == 1 and runs[0].is_dir() and not runs[0].is_symlink(), 'source recovery consumer is unavailable')
    root = runs[0]
    wheels = list((root / 'wheel').glob('bijux_mkdocs-*.whl'))
    require(len(wheels) == 1 and wheels[0].is_file() and not wheels[0].is_symlink(), 'source recovery wheel is unavailable')
    python = root / 'python/bin/python'
    require(python.is_file(), 'source recovery Python environment is unavailable')
    python_environment = {key: value for key, value in os.environ.items()
                          if key not in {'PYTHONPATH', 'PYTHONHOME', 'GH_TOKEN', 'GITHUB_TOKEN'}}
    python_environment['PYTHONDONTWRITEBYTECODE'] = '1'
    imported = subprocess.run([str(python), '-c', 'from pathlib import Path; import bijux_mkdocs; print(Path(bijux_mkdocs.__file__).resolve().parent)'],
                              cwd=root, capture_output=True, text=True, check=True, env=python_environment)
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
        checked = subprocess.run(command, cwd=site, check=False, capture_output=True, timeout=180, env=python_environment)
        require(checked.returncode == 0, name + ' source recovery check failed: ' + checked.stderr[-4096:].decode(errors='replace'))
        receipts[name] = hashlib.sha256(data).hexdigest()
    clean()
    run, attempt = native_attempt()
    result = {'schema': 1, 'line': 'mkdocs', 'kind': 'source', 'validation': 'passed',
            'source': selected['revision'], 'run': run, 'attempt': attempt,
            'source_files': verification['files'], 'wheel_sha256': hashlib.sha256(wheels[0].read_bytes()).hexdigest(),
            'receipts': receipts}
    if gnss is not None:
        gnss = gnss.absolute()
        require(gnss.is_relative_to(contracts.ROOT.parent / 'artifacts') and gnss.is_dir()
                and not any(path.is_symlink() for path in (gnss, *gnss.parents)), 'GNSS recovery checkout is invalid')
        def git(*args: str) -> str:
            return subprocess.run(['git', '-c', 'core.fsmonitor=false', '-C', str(gnss), *args],
                                  env=environment, capture_output=True, text=True, timeout=30, check=True).stdout.strip()
        require(not git('status', '--porcelain=v1', '--untracked-files=all')
                and git('remote', 'get-url', 'origin') in ('https://github.com/bijux/bijux-gnss', 'https://github.com/bijux/bijux-gnss.git'),
                'GNSS recovery checkout differs from the accepted repository')
        gnss_consumer.require_full_history(gnss, env=environment)
        revision = git('rev-parse', 'HEAD')
        require(bool(re.fullmatch(r'[a-f0-9]{40}', revision)), 'GNSS recovery revision is invalid')
        removed = gnss_consumer.prepare(gnss)
        target = checkout.parent / 'gnss-recovery'
        require(not target.exists(), 'GNSS recovery output already exists')
        target.mkdir()
        (target / 'scratch').mkdir()
        command = [str(python), '-m', 'bijux_mkdocs.consumer', '--input', str(gnss), '--output', str(target / 'site'),
                   '--scratch', str(target / 'scratch')]
        rendered = subprocess.run(command, cwd=gnss, capture_output=True, timeout=240, check=False, env=python_environment)
        require(rendered.returncode == 0, 'GNSS source recovery build failed: ' + failure_detail(rendered))
        receipt_path = target / 'receipt.json'
        receipt_path.write_bytes(rendered.stdout)
        receipt = json.loads(rendered.stdout)
        require(isinstance(receipt.get('output'), dict) and all(name in receipt['output'] for name in (
            'index.html', 'search/search_index.json', 'sitemap.xml', 'bijux-gnss-nav/quality/invariants/index.html')),
            'GNSS recovery output is incomplete')
        checked = subprocess.run([*command, '--check', str(receipt_path)], cwd=gnss, capture_output=True,
                                 timeout=180, check=False, env=python_environment)
        require(checked.returncode == 0, 'GNSS source recovery check failed: ' + failure_detail(checked))
        for name in ('root', 'nested'):
            site = root / name
            command = [str(python), '-m', 'bijux_mkdocs.consumer', '--input', str(site / 'input'),
                       '--output', str(site / 'output'), '--scratch', str(site / 'scratch'), '--check', str(site / 'receipt.json')]
            checked = subprocess.run(command, cwd=site, capture_output=True, timeout=180, check=False, env=python_environment)
            require(checked.returncode == 0, name + ' source recovery changed after GNSS: ' + checked.stderr[-4096:].decode(errors='replace'))
        clean()
        manifest = json.dumps(receipt['output'], sort_keys=True, separators=(',', ':')).encode()
        result['gnss'] = {'source': revision, 'output_files': len(receipt['output']),
                          'manifest_sha256': hashlib.sha256(manifest).hexdigest(), 'removed_projections': removed}
    return result


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--checkout', type=Path, required=True)
    parser.add_argument('--gnss', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    destination = args.output.absolute()
    require(destination.is_relative_to(contracts.ROOT.parent / 'artifacts')
            and not any(path.is_symlink() for path in (destination, *destination.parents)), 'recovery output must be owned')
    result = capture(args.checkout, args.gnss)
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_text(json.dumps(result, sort_keys=True) + '\n')
    print(json.dumps(result, sort_keys=True))


if __name__ == '__main__':
    main()
