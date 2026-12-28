"""Compare a candidate's actual runtime and bundled bytes with reviewed inputs."""
from __future__ import annotations

import hashlib
import json
from pathlib import Path
import re
import subprocess

from . import contracts
from .admission import REVISION, require

PROBE = r'''
import hashlib,importlib.metadata,json,platform,re,sys
from pathlib import Path
root=Path('/opt/bijux-ui')
def sha(path): return hashlib.sha256(path.read_bytes()).hexdigest()
bundle={}
for path in sorted((root/'mkdocs').rglob('*')):
    if path.is_symlink(): raise ValueError('bundled source alias')
    if path.is_file(): bundle[path.relative_to(root/'mkdocs').as_posix()]=sha(path)
packages={}
for distribution in importlib.metadata.distributions():
    name=re.sub(r'[-_.]+','-',distribution.metadata['Name']).lower()
    if name in packages: raise ValueError('duplicate installed package')
    packages[name]=distribution.version
print(json.dumps({'schema':1,'python':platform.python_version(),'implementation':platform.python_implementation(),
 'system':platform.system(),'machine':platform.machine(),'python_executable_sha256':sha(Path(sys.executable).resolve()),
 'source':json.loads((root/'source.json').read_text()),'profile_sha256':sha(root/'profile.json'),
 'interface_sha256':sha(root/'build_consumer.py'),'notice_sha256':sha(root/'LICENSE'),
 'bundle_sha256':hashlib.sha256(json.dumps(bundle,sort_keys=True,separators=(',',':')).encode()).hexdigest(),
 'bundle_files':len(bundle),'packages':packages},sort_keys=True))
'''


def aggregate(root: Path) -> tuple[str, int]:
    files = {}
    for path in sorted(root.rglob('*')):
        require(not path.is_symlink(), 'reviewed bundled source contains an alias')
        if path.is_file():
            files[path.relative_to(root).as_posix()] = hashlib.sha256(path.read_bytes()).hexdigest()
    require(bool(files), 'reviewed bundled source is empty')
    data = json.dumps(files, sort_keys=True, separators=(',', ':')).encode()
    return hashlib.sha256(data).hexdigest(), len(files)


def expectation(source: str) -> dict:
    require(bool(REVISION.fullmatch(source)), 'runtime source revision is invalid')
    profile, profile_sha256 = contracts.profile()
    packages = {}
    for line in (contracts.ROOT / 'shared/bijux-docs/security/runtime/requirements.lock').read_text().splitlines():
        value = line.strip()
        if not value or value.startswith('#') or re.fullmatch(r'--hash=sha256:[a-f0-9]{64}(?: \\)?', value):
            continue
        match = re.fullmatch(r'([A-Za-z0-9_.-]+)==([^\s]+) \\', value)
        require(match is not None, 'runtime dependency lock has an unsupported entry')
        name = re.sub(r'[-_.]+', '-', match[1]).lower()
        require(name not in packages, 'duplicate runtime dependency')
        packages[name] = match[2]
    require(not (set(packages) & set(profile['base_packages'])), 'base package duplicates a runtime dependency')
    packages.update(profile['base_packages'])
    bundle_sha256, bundle_files = aggregate(contracts.ROOT / 'shared/bijux-docs')
    def sha(path: Path) -> str:
        return hashlib.sha256(path.read_bytes()).hexdigest()
    return {'schema': 1, 'source': source, 'profile_sha256': profile_sha256,
            'python': profile['runtime']['version'], 'implementation': profile['runtime']['implementation'],
            'system': 'Linux', 'machine': 'x86_64', 'packages': packages,
            'interface_sha256': sha(contracts.ROOT / 'tooling/build_consumer.py'),
            'notice_sha256': sha(contracts.ROOT / 'LICENSE'),
            'bundle_sha256': bundle_sha256, 'bundle_files': bundle_files}


def compare(observed: dict, expected: dict) -> None:
    require(isinstance(observed, dict) and isinstance(expected, dict)
            and type(expected.get('schema')) is int and expected['schema'] == 1
            and type(observed.get('schema')) is int and observed['schema'] == 1,
            'runtime observations are unavailable')
    require(isinstance(expected.get('source'), str) and bool(REVISION.fullmatch(expected['source'])),
            'reviewed runtime source is unavailable')
    require(observed.get('source') == {'repository': 'https://github.com/bijux/bijux-ui', 'revision': expected['source']},
            'runtime source identity changed')
    for name in ['schema', 'profile_sha256', 'python', 'implementation', 'system', 'machine',
                 'interface_sha256', 'notice_sha256', 'bundle_sha256', 'bundle_files']:
        require(observed.get(name) == expected[name], 'runtime differs from reviewed input: ' + name)
    require(isinstance(observed.get('python_executable_sha256'), str)
            and bool(re.fullmatch(r'[a-f0-9]{64}', observed['python_executable_sha256'])), 'physical Python identity is unavailable')
    packages = observed.get('packages')
    require(packages == expected['packages'], 'installed runtime dependency closure changed')


def docker(arguments: list[str], *, env: dict | None = None) -> bytes:
    command = subprocess.run(['docker', *arguments], env=env, capture_output=True, timeout=180, check=False)
    require(command.returncode == 0 and len(command.stdout) <= 16 * 1024 * 1024, 'Docker runtime observation is unavailable')
    return command.stdout


def verify(reference: str, expected: dict, image_id: str | None = None) -> dict:
    source = expected['source']
    require(reference == 'bijux-ui-mkdocs-candidate:' + source
            or reference.startswith(contracts.IMAGE + '@') and bool(contracts.DIGEST.fullmatch(reference.removeprefix(contracts.IMAGE + '@'))),
            'runtime image reference is not immutable or source-bound')
    values = json.loads(docker(['image', 'inspect', reference]))
    require(isinstance(values, list) and len(values) == 1, 'image census is incomplete')
    actual = contracts.image(values[0], source, expected['profile_sha256'])
    require(image_id is None or actual == image_id, 'image differs from the tested build')
    observed = json.loads(docker(['run', '--rm', '--network', 'none', '--read-only', '--tmpfs', '/tmp:rw,noexec,nosuid,nodev',
                                  '--entrypoint', 'python', actual, '-c', PROBE]))
    compare(observed, expected)
    docker(['run', '--rm', '--network', 'none', '--read-only', '--tmpfs', '/tmp:rw,noexec,nosuid,nodev',
            '--entrypoint', 'python', actual, '-m', 'pip', 'check'])
    return {'schema': 1, 'line': 'mkdocs', 'image': reference, 'image_id': actual, 'expectation': expected,
            'observation': observed, 'scope': 'runtime and bundled-byte equality; provenance admission is separate'}
