#!/usr/bin/env python3
"""Build read-only authored inputs with the image's bundled MkDocs shell."""
from __future__ import annotations

import argparse
import hashlib
import importlib.metadata
import json
import os
from pathlib import Path
import platform
import shutil
import stat
import subprocess
import sys
import tempfile
from types import ModuleType
from urllib.parse import urlsplit


BUNDLE = globals().get('_BIJUX_BUNDLE', Path(__file__).resolve().parent)
EXCLUDED = {'.git', 'artifacts', 'node_modules', '__pycache__'}


def navigation_directory(source: Path, name: str | None, original: dict[str, str]) -> dict | None:
    """Read optional, inventoried navigation data without contacting its publisher."""
    if name is None:
        return None
    relative = Path(name)
    if (not name or relative.is_absolute() or '..' in relative.parts
            or relative.as_posix() != name or name not in original):
        raise ValueError('navigation directory must be an inventoried relative input file')
    path = source / relative
    if path.is_symlink() or not path.is_file():
        raise ValueError('navigation directory must be a physical input file')
    data = path.read_bytes()
    digest = hashlib.sha256(data).hexdigest()
    if digest != original[name]:
        raise ValueError('navigation directory changed during reading')

    def unique(pairs):
        result = {}
        for key, value in pairs:
            if key in result:
                raise ValueError('navigation directory contains a duplicate field')
            result[key] = value
        return result

    value = json.loads(data, object_pairs_hook=unique)
    if (not isinstance(value, dict) or set(value) != {'schema', 'label', 'links'}
            or type(value['schema']) is not int or value['schema'] != 1
            or not isinstance(value['label'], str) or not value['label'].strip()
            or not isinstance(value['links'], list)):
        raise ValueError('navigation directory schema is invalid')
    keys = set()
    for link in value['links']:
        if (not isinstance(link, dict) or set(link) != {'key', 'label', 'url'}
                or any(not isinstance(link[key], str) or not link[key].strip() for key in ('key', 'label', 'url'))
                or link['key'] in keys):
            raise ValueError('navigation directory link is invalid or duplicated')
        try:
            url = urlsplit(link['url'])
            valid = url.scheme in ('http', 'https') and bool(url.hostname) and url.username is None and url.password is None
            url.port
        except ValueError:
            valid = False
        if not valid or any(char.isspace() or ord(char) < 32 for char in link['url']):
            raise ValueError('navigation directory URL must be absolute HTTP(S) without credentials')
        keys.add(link['key'])
    return {'path': name, 'sha256': digest, 'label': value['label'], 'links': value['links']}


def load_bundle_module(relative: str, expected: str) -> ModuleType:
    """Execute only the module bytes already admitted by the bundle inventory."""
    path = BUNDLE / relative
    data = path.read_bytes()
    if hashlib.sha256(data).hexdigest() != expected:
        raise ValueError('bundled contract changed after inventory')
    module = ModuleType('bijux_bundle_contract')
    module.__file__ = str(path)
    exec(compile(data, str(path), 'exec'), module.__dict__)
    return module


def authored_link(path: Path, root: Path) -> tuple[str, Path]:
    """Admit only a relative link to a physical target inside authored inputs."""
    raw = os.readlink(path)
    target = Path(raw)
    if not raw or target.is_absolute():
        raise ValueError('authored links must be relative and remain in the input')
    parts = list(path.parent.relative_to(root).parts)
    descended = False
    for index, part in enumerate(target.parts):
        if part == '..':
            if not parts or descended:
                raise ValueError('authored link must use a canonical in-input target')
            parts.pop()
        elif part != '.':
            descended = True
            parts.append(part)
            candidate = root.joinpath(*parts)
            try:
                info = candidate.lstat()
            except OSError as error:
                raise ValueError('authored link target is unavailable') from error
            if stat.S_ISLNK(info.st_mode):
                raise ValueError('authored link targets cannot traverse other links')
            if index < len(target.parts) - 1 and not stat.S_ISDIR(info.st_mode):
                raise ValueError('authored link target has a non-directory parent')
    if not parts or parts[0] in EXCLUDED:
        raise ValueError('authored link target must be within inventoried input')
    resolved = root.joinpath(*parts)
    info = resolved.lstat()
    if not (stat.S_ISREG(info.st_mode) or stat.S_ISDIR(info.st_mode)):
        raise ValueError('authored link target must be a physical file or directory')
    if stat.S_ISDIR(info.st_mode):
        def unavailable(error: OSError) -> None:
            raise ValueError('authored directory link target is unavailable') from error
        for current, directories, files in os.walk(resolved, followlinks=False, onerror=unavailable):
            if any((Path(current) / name).is_symlink() for name in [*directories, *files]):
                raise ValueError('authored directory links cannot contain other links')
    return raw, resolved


def link_identity(target: str) -> str:
    return hashlib.sha256(b'symlink\0' + os.fsencode(target)).hexdigest()


def inventory(root: Path, *, authored: bool = False) -> dict[str, str]:
    if not root.is_dir() or any(path.is_symlink() for path in [root, *root.parents]):
        raise ValueError('inventory requires an existing physical directory')
    result = {}
    for path in sorted(root.rglob('*')):
        relative = path.relative_to(root)
        if authored and relative.parts[0] in EXCLUDED:
            continue
        if path.is_symlink() and authored:
            target, _ = authored_link(path, root)
            result[relative.as_posix()] = link_identity(target)
            continue
        if path.is_symlink() or not (path.is_file() or path.is_dir()):
            raise ValueError('only physical regular input files and directories are supported: ' + str(relative))
        if path.is_file():
            result[relative.as_posix()] = hashlib.sha256(path.read_bytes()).hexdigest()
    return result


def copy_inputs(source: Path, project: Path, original: dict[str, str]) -> None:
    for name, digest in original.items():
        item = source / name
        target = project / name
        target.parent.mkdir(parents=True, exist_ok=True)
        if item.is_symlink():
            link, resolved = authored_link(item, source)
            if link_identity(link) != digest:
                raise ValueError('authored link changed during copying')
            if resolved.is_dir():
                (project / resolved.relative_to(source)).mkdir(parents=True, exist_ok=True)
            target.symlink_to(link, target_is_directory=resolved.is_dir())
        else:
            shutil.copyfile(item, target)


def directories(source: Path, output: Path, scratch: Path) -> tuple[Path, Path, Path]:
    paths = [source, output, scratch]
    for path in paths:
        for ancestor in [path, *path.parents]:
            if ancestor.is_symlink():
                raise ValueError('input, output and scratch aliases are unsupported')
    source, output, scratch = [path.resolve() for path in paths]
    if not source.is_dir() or not scratch.is_dir():
        raise ValueError('input and scratch must be existing physical directories')
    if any(left == right or left in right.parents for i, left in enumerate([source, output, scratch])
           for j, right in enumerate([source, output, scratch]) if i != j):
        raise ValueError('input, output and scratch must be disjoint')
    if output.exists() and (not output.is_dir() or any(output.iterdir())):
        raise ValueError('output must be absent or an empty directory')
    return source, output, scratch


def install(source: Path, destination: Path) -> None:
    destination.parent.mkdir(parents=True, exist_ok=True)
    if destination.exists() and destination.read_bytes() != source.read_bytes():
        raise ValueError('authored input conflicts with a bundled asset: ' + str(destination))
    shutil.copyfile(source, destination)


def install_templates(custom: Path, overrides: Path, *, analytics_configured: bool = False) -> None:
    """Allow the authored extension and existing copies of the bundled shell."""
    for name in inventory(custom):
        if name == 'partials/site-head.html':
            install(custom / name, overrides / name)
            continue
        if name == 'partials/integrations/analytics/plausible.html' and not analytics_configured:
            continue
        bundled = overrides / name
        if (bundled.is_symlink() or not bundled.is_file()
                or bundled.read_bytes() != (custom / name).read_bytes()):
            raise ValueError('authored template is not an identical bundled shell file: ' + name)


def git_environment(source: Path) -> dict[str, str]:
    environment = {key: value for key, value in os.environ.items() if not key.startswith('GIT_')}
    return {**environment, 'GIT_CONFIG_NOSYSTEM': '1', 'GIT_CONFIG_GLOBAL': '/dev/null',
            'GIT_NO_REPLACE_OBJECTS': '1', 'GIT_OPTIONAL_LOCKS': '0', 'GIT_TERMINAL_PROMPT': '0',
            'GIT_CONFIG_COUNT': '1', 'GIT_CONFIG_KEY_0': 'safe.directory',
            'GIT_CONFIG_VALUE_0': str(source)}


def git_history(source: Path) -> dict | None:
    gitdir = source / '.git'
    if gitdir.is_symlink():
        raise ValueError('Git-backed input requires a physical .git directory')
    if not gitdir.exists():
        return None
    if not gitdir.is_dir():
        raise ValueError('Git-backed input requires a physical .git directory')
    def git(*args: str) -> str:
        return subprocess.run(['git', '-C', str(source), *args], check=True,
                              capture_output=True, text=True, env=git_environment(source)).stdout.strip()
    head = git('rev-parse', 'HEAD')
    history = git('rev-list', '--topo-order', 'HEAD')
    return {'head': head, 'history_sha256': hashlib.sha256(history.encode()).hexdigest(),
            'shallow': git('rev-parse', '--is-shallow-repository') == 'true'}


def copy_git_history(source: Path, project: Path, history: dict) -> None:
    with tempfile.TemporaryDirectory(prefix='git-trust-', dir=project.parent) as temporary:
        configuration = Path(temporary) / 'config'
        environment = git_environment(source)
        for directory in (source, source / '.git'):
            subprocess.run(['git', 'config', '--file', str(configuration), '--add', 'safe.directory', str(directory)],
                           check=True, capture_output=True, env=environment)
        environment['GIT_CONFIG_GLOBAL'] = str(configuration)
        subprocess.run(['git', 'clone', '--no-local', '--no-checkout', '--single-branch',
                        '--', str(source), str(project)], check=True, capture_output=True, env=environment)
    if git_history(project) != history:
        raise ValueError('copied Git history differs from input')


def identity() -> dict:
    metadata = BUNDLE / '_distribution' if (BUNDLE / '_distribution').is_dir() else BUNDLE.parent
    return {'interface': 'bijux-ui/mkdocs-image',
            'interface_sha256': hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),
            'source': json.loads((metadata / 'source.json').read_text()),
            'profile_sha256': hashlib.sha256((metadata / 'profile.json').read_bytes()).hexdigest(),
            'platform': {'system': platform.system(), 'machine': platform.machine()},
            'python': sys.version.split()[0],
            'notice_sha256': hashlib.sha256((metadata / 'LICENSE').read_bytes()).hexdigest(),
            'packages': {name: importlib.metadata.version(name) for name in ['mkdocs', 'mkdocs-material', 'pymdown-extensions']}}


def build(source: Path, output: Path, scratch: Path, config: str = 'mkdocs.yml', directory: str | None = None) -> dict:
    source, output, scratch = directories(source, output, scratch)
    relative = Path(config)
    if relative.is_absolute() or '..' in relative.parts or relative.as_posix() != config:
        raise ValueError('config must be a canonical relative input path')
    original = inventory(source, authored=True)
    navigation = navigation_directory(source, directory, original)
    history = git_history(source)
    if config not in original:
        raise ValueError('configuration is missing from the input inventory')
    bundle = inventory(BUNDLE)
    subprocess.run([sys.executable, '-B', str(BUNDLE / 'tooling/material/build_runtime.py'),
                    '--shared-root', str(BUNDLE), '--check'], check=True, capture_output=True)
    work = Path(tempfile.mkdtemp(prefix='mkdocs-consumer-', dir=scratch))
    project = work / 'project'
    if history is not None:
        copy_git_history(source, project, history)
    copy_inputs(source, project, original)
    from mkdocs.config import load_config
    from mkdocs.commands.build import build as render
    from mkdocs.theme import Theme
    from pathspec import PathSpec
    configuration = load_config(config_file=str(project / config), strict=True)
    if navigation is not None:
        extra = dict(configuration.extra)
        bijux = dict(extra.get('bijux', {}))
        bijux.update(hub_links=navigation['links'], directory_label=navigation['label'])
        extra['bijux'] = bijux
        configuration.extra = extra
    docs = Path(configuration.docs_dir).resolve()
    if not docs.is_relative_to(project) or not docs.is_dir():
        raise ValueError('docs_dir must name a copied input directory')
    if configuration.theme.name != 'material':
        raise ValueError('the bundled shell supports the Material theme only')
    baseline = json.loads((BUNDLE / 'config/mkdocs-baseline.json').read_text())
    overrides = work / 'overrides'
    overrides.mkdir()
    for path in (BUNDLE / 'partials').rglob('*.html'):
        name = path.relative_to(BUNDLE / 'partials')
        install(path, overrides / (name if name.as_posix() == 'main.html' else Path('partials') / name))
    standard = {Path(path).resolve() for path in Theme(name='material').dirs}
    custom_dirs = [Path(path).resolve() for path in configuration.theme.dirs if Path(path).resolve() not in standard]
    if len(custom_dirs) > 1:
        raise ValueError('only one authored template directory is supported')
    if custom_dirs:
        custom = custom_dirs[0]
        if not custom.is_relative_to(project):
            raise ValueError('custom_dir must remain in the copied input')
        install_templates(custom, overrides, analytics_configured='analytics' in configuration.extra)
    theme = dict(configuration.theme)
    theme.pop('name', None)
    theme.pop('custom_dir', None)
    theme['font'] = False
    theme['features'] = list(dict.fromkeys([*baseline['theme']['required_features'], *theme.get('features', [])]))
    settings = configuration.extra.get('bijux', {})
    if isinstance(settings, dict) and settings.get('repository'):
        for name in ['logo', 'favicon']:
            if not theme.get(name):
                theme[name] = baseline['theme'][name]
    configuration.theme = Theme(name='material', custom_dir=str(overrides), **theme)
    resource_path = 'tooling/configuration/shell_resources.py'
    resources = load_bundle_module(resource_path, bundle[resource_path])
    for directory in ('assets', 'styles', 'scripts'):
        for name in inventory(BUNDLE / directory):
            if name.endswith('README.md'):
                continue
            destination = resources.destination(directory + '/' + name)
            install(BUNDLE / directory / name, docs / destination)
            if directory == 'scripts' and destination != 'assets/javascripts/shell/' + name:
                install(BUNDLE / directory / name, docs / 'assets/javascripts/shell' / name)
    for field in ['extra_css', 'extra_javascript']:
        current = getattr(configuration, field)
        required = baseline[field]
        setattr(configuration, field, [*required, *[entry for entry in current if str(entry) not in required]])
    # Authored configuration and hooks are trusted code; this interface is not a sandbox.
    configuration.site_dir = str(output)
    configuration.exclude_docs = (configuration.exclude_docs or PathSpec([])) + PathSpec.from_lines('gitwildmatch', ['/overrides/', '/hooks/'])
    render(configuration, dirty=False)
    if original != inventory(source, authored=True) or history != git_history(source) or bundle != inventory(BUNDLE):
        raise ValueError('input or bundled source changed during rendering')
    output_files = inventory(output)
    runtime_identity = identity()
    verifier_path = 'tooling/verification/artifact_receipt.py'
    verifier = load_bundle_module(verifier_path, bundle[verifier_path])
    artifact_manifest = verifier.manifest(output_files, config, runtime_identity['source'])
    return {'schema': 1, 'line': 'mkdocs', 'configuration': config, 'input': original, 'git_history': history, 'bundle': bundle,
            'output': output_files, **runtime_identity, 'artifact_manifest': artifact_manifest,
            'navigation_directory': navigation, 'scratch': str(work), 'release_qualification': False}


def check(source: Path, output: Path, receipt: dict, config: str = 'mkdocs.yml', directory: str | None = None) -> dict:
    bundle = inventory(BUNDLE)
    if receipt.get('bundle') != bundle:
        raise ValueError('bundled assets differ from the build receipt')
    verifier_path = 'tooling/verification/artifact_receipt.py'
    verifier = load_bundle_module(verifier_path, bundle[verifier_path])
    observed = {'configuration': config, 'input': inventory(source, authored=True),
                'git_history': git_history(source), 'bundle': bundle, 'output': inventory(output), **identity()}
    verifier.compare(receipt, observed)
    if receipt.get('navigation_directory') != navigation_directory(source, directory, observed['input']):
        raise ValueError('navigation directory differs from the build receipt')
    if bundle != inventory(BUNDLE):
        raise ValueError('bundled assets changed during receipt verification')
    return {'schema': 1, 'validation': 'passed', 'scope': 'local byte equality; not provenance or release admission'}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--input', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--scratch', type=Path, required=True)
    parser.add_argument('--config', default='mkdocs.yml')
    parser.add_argument('--directory', help='optional navigation JSON path relative to the input')
    parser.add_argument('--check', type=Path, help='verify a retained build receipt without rendering')
    args = parser.parse_args()
    result = (check(args.input, args.output, json.loads(args.check.read_text()), args.config, args.directory) if args.check
              else build(args.input, args.output, args.scratch, args.config, args.directory))
    print(json.dumps(result, sort_keys=True))


if __name__ == '__main__':
    main()
