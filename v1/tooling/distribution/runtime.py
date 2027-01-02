"""Compare a candidate's actual runtime and bundled bytes with reviewed inputs."""
from __future__ import annotations

import hashlib
import json
from pathlib import Path
import re
import subprocess

from . import contracts, packaging_payloads
from .admission import REVISION, require

PROBE = Path(packaging_payloads.__file__).read_text() + r'''
import hashlib,importlib.metadata,importlib.util,json,platform,re,subprocess,sys,sysconfig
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
contract=json.loads(sys.argv[1])
result={'schema':contract['schema'],'python':platform.python_version(),'implementation':platform.python_implementation(),
 'system':platform.system(),'machine':platform.machine(),'python_executable_sha256':sha(Path(sys.executable).resolve()),
 'source':json.loads((root/'source.json').read_text()),'profile_sha256':sha(root/'profile.json'),
 'interface_sha256':sha(root/'build_consumer.py'),'notice_sha256':sha(root/'LICENSE'),
 'bundle_sha256':hashlib.sha256(json.dumps(bundle,sort_keys=True,separators=(',',':')).encode()).hexdigest(),
 'bundle_files':len(bundle),'packages':packages}
if contract['schema']==2:
    result['packaging_payloads']=installed(contract['packaging_payloads'])
    bootstrap=Path(sysconfig.get_path('stdlib'))/'ensurepip'
    result['bootstrap']={'ensurepip':bool(bootstrap.exists() or bootstrap.is_symlink() or importlib.util.find_spec('ensurepip') is not None)}
    if contract.get('git_package'):
        result['git_package']={'record':json.loads((root/'git-package.json').read_text()),
         'installed_version':subprocess.check_output(['dpkg-query','-W','-f=${Version}','git'],text=True).strip(),
         'binary_sha256':sha(Path('/usr/bin/git'))}
print(json.dumps(result,sort_keys=True))
'''

EXPECTED = {'schema', 'source', 'profile_sha256', 'python', 'implementation', 'system', 'machine',
            'packages', 'interface_sha256', 'notice_sha256', 'bundle_sha256', 'bundle_files'}


def probe_contract(value: dict) -> dict:
    require(isinstance(value, dict) and type(value.get('schema')) is int and value['schema'] in {1, 2},
            'runtime expectation schema is unavailable')
    if value['schema'] == 1:
        require(set(value) == EXPECTED and value.get('profile_sha256') == contracts.HISTORICAL_PROFILE_SHA256,
                'historical runtime expectation does not name the reviewed original profile')
        return {'schema': 1}
    fields = EXPECTED | {'packaging_payloads', 'bootstrap'}
    if 'git_package' in value:
        fields |= {'git_package'}
        observed = value['git_package']
        record = observed.get('record') if isinstance(observed, dict) else None
        require(isinstance(record, dict) and set(record) == {'schema', 'package', 'version', 'architecture',
                    'archive_url', 'archive_sha256', 'binary_sha256'}
                and type(record.get('schema')) is int and record['schema'] == 1 and record.get('package') == 'git'
                and record.get('architecture') == 'amd64' and isinstance(record.get('version'), str)
                and bool(re.fullmatch(r'[A-Za-z0-9.+:~_-]+', record['version']))
                and isinstance(record.get('archive_url'), str)
                and bool(re.fullmatch(r'https://deb\.debian\.org/debian/pool/main/g/git/git_[A-Za-z0-9.+~_-]+_amd64\.deb',
                                      record['archive_url']))
                and all(isinstance(record.get(name), str) and re.fullmatch(r'[a-f0-9]{64}', record[name])
                        for name in ('archive_sha256', 'binary_sha256'))
                and observed == {'record': record, 'installed_version': record['version'],
                                 'binary_sha256': record['binary_sha256']},
                'Git package expectation differs from the reviewed lock')
    else:
        require(value.get('profile_sha256') == contracts.PREVIOUS_PROFILE_SHA256,
                'runtime expectation lacks the reviewed Git package')
    require(set(value) == fields
            and isinstance(value['bootstrap'], dict) and set(value['bootstrap']) == {'ensurepip'}
            and value['bootstrap']['ensurepip'] is False, 'packaging runtime expectation is incomplete')
    packaging_payloads.validate(value['packaging_payloads'])
    require(isinstance(value.get('packages'), dict)
            and all(value['packages'].get(name) == tool['version']
                    for name, tool in value['packaging_payloads']['tools'].items()),
            'packaging library versions differ from the runtime closure')
    return {'schema': 2, 'packaging_payloads': value['packaging_payloads'],
            'git_package': 'git_package' in value}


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
    lock = contracts.policy_bytes(contracts.ROOT / 'shared/bijux-docs/security/runtime/requirements.lock')
    require(hashlib.sha256(lock).hexdigest() == profile['runtime']['requirements_sha256'], 'runtime lock changed during observation')
    for line in lock.decode().splitlines():
        value = line.strip()
        if not value or value.startswith('#') or re.fullmatch(r'--hash=sha256:[a-f0-9]{64}(?: \\)?', value):
            continue
        match = re.fullmatch(r'([A-Za-z0-9_.-]+)==([^\s]+) \\', value)
        require(match is not None, 'runtime dependency lock has an unsupported entry')
        name = re.sub(r'[-_.]+', '-', match[1]).lower()
        require(name not in packages, 'duplicate runtime dependency')
        packages[name] = match[2]
    require(not (set(packages) & set(profile['packaging_tools'])), 'packaging tool duplicates a runtime dependency')
    packages.update(profile['packaging_tools'])
    payloads, payload_bytes = contracts.document(contracts.ROOT / 'distribution/packaging-payloads.json')
    require(hashlib.sha256(payload_bytes).hexdigest() == profile['runtime']['packaging_payloads_sha256'],
            'packaging payload policy changed during observation')
    bundle_sha256, bundle_files = aggregate(contracts.ROOT / 'shared/bijux-docs')
    git_package, _ = contracts.git_package()
    def sha(path: Path) -> str:
        return hashlib.sha256(path.read_bytes()).hexdigest()
    return {'schema': 2, 'source': source, 'profile_sha256': profile_sha256,
            'python': profile['runtime']['version'], 'implementation': profile['runtime']['implementation'],
            'system': 'Linux', 'machine': 'x86_64', 'packages': packages,
            'interface_sha256': sha(contracts.ROOT / 'tooling/build_consumer.py'),
            'notice_sha256': sha(contracts.ROOT / 'LICENSE'),
            'bundle_sha256': bundle_sha256, 'bundle_files': bundle_files,
            'packaging_payloads': payloads, 'bootstrap': {'ensurepip': False},
            'git_package': {'record': git_package, 'installed_version': git_package['version'],
                            'binary_sha256': git_package['binary_sha256']}}


def compare(observed: dict, expected: dict) -> None:
    probe_contract(expected)
    require(isinstance(observed, dict) and isinstance(expected, dict)
            and type(observed.get('schema')) is int and observed['schema'] == expected['schema'],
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
    if expected['schema'] == 2:
        packaging_payloads.compare(expected['packaging_payloads'], observed.get('packaging_payloads'))
        require(isinstance(observed.get('bootstrap'), dict) and set(observed['bootstrap']) == {'ensurepip'}
                and observed['bootstrap']['ensurepip'] is False, 'obsolete installer bootstrap remains available')
        if 'git_package' in expected:
            git = observed.get('git_package')
            record = git.get('record') if isinstance(git, dict) else None
            require(isinstance(record, dict) and type(record.get('schema')) is int
                    and git == expected['git_package'], 'installed Git package identity changed')


def docker(arguments: list[str], *, env: dict | None = None) -> bytes:
    command = subprocess.run(['docker', *arguments], env=env, capture_output=True, timeout=180, check=False)
    require(command.returncode == 0 and len(command.stdout) <= 16 * 1024 * 1024, 'Docker runtime observation is unavailable')
    return command.stdout


def verify(reference: str, expected: dict, image_id: str | None = None) -> dict:
    contract = probe_contract(expected)
    source = expected['source']
    require(reference == 'bijux-ui-mkdocs-candidate:' + source
            or reference.startswith(contracts.IMAGE + '@') and bool(contracts.DIGEST.fullmatch(reference.removeprefix(contracts.IMAGE + '@'))),
            'runtime image reference is not immutable or source-bound')
    values = json.loads(docker(['image', 'inspect', reference]))
    require(isinstance(values, list) and len(values) == 1, 'image census is incomplete')
    actual = contracts.image(values[0], source, expected['profile_sha256'])
    require(image_id is None or actual == image_id, 'image differs from the tested build')
    observed = json.loads(docker(['run', '--rm', '--network', 'none', '--read-only', '--tmpfs', '/tmp:rw,noexec,nosuid,nodev',
                                  '--entrypoint', 'python', actual, '-c', PROBE, json.dumps(contract)]))
    compare(observed, expected)
    docker(['run', '--rm', '--network', 'none', '--read-only', '--tmpfs', '/tmp:rw,noexec,nosuid,nodev',
            '--entrypoint', 'python', actual, '-m', 'pip', 'check'])
    return {'schema': 1, 'line': 'mkdocs', 'image': reference, 'image_id': actual, 'expectation': expected,
            'observation': observed, 'scope': ('runtime, packaging-library/bootstrap and bundled-byte equality'
                if expected['schema'] == 2 else 'historical runtime and bundled-byte equality')
                + '; provenance admission is separate'}
