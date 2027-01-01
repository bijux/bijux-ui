"""Check ownership and dynamic loading of the MkDocs runtime Python tree."""
from __future__ import annotations

import argparse
import ast
from collections import Counter
from datetime import date
import importlib.util
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
POLICY = Path(__file__).with_name('module-boundaries.json')
LOADERS = frozenset({'exec', 'eval', '__import__', 'importlib.import_module', 'importlib.util.spec_from_file_location'})
ROLES = frozenset({'configuration', 'rendering', 'verification', 'provider', 'release', 'development', 'adapter'})


def runtime_files(root: Path) -> list[Path]:
    return sorted(p for p in root.rglob('*.py') if p.is_file()
                  and not any(part in {'tests', 'artifacts', '__pycache__', 'node_modules'} for part in p.relative_to(root).parts))


def inspect(path: Path) -> tuple[Counter, list[str]]:
    tree = ast.parse(path.read_text(encoding='utf-8'), filename=str(path))
    loaders: Counter = Counter()
    errors: list[str] = []
    aliases: dict[str, str] = {}
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                aliases[alias.asname or alias.name.split('.')[0]] = alias.name if alias.asname else alias.name.split('.')[0]
        elif isinstance(node, ast.ImportFrom) and node.level == 0 and node.module:
            for alias in node.names:
                if alias.name != '*':
                    aliases[alias.asname or alias.name] = node.module + '.' + alias.name
    for node in ast.walk(tree):
        names: list[str] = []
        if isinstance(node, ast.Import):
            names = [alias.name for alias in node.names]
        elif isinstance(node, ast.ImportFrom) and node.level == 0:
            names = [node.module or '']
        elif isinstance(node, ast.Call):
            name = ast.unparse(node.func)
            first, separator, rest = name.partition('.')
            name = aliases.get(first, first) + (separator + rest if separator else '')
            name = name.removeprefix('builtins.')
            if name in LOADERS:
                loaders[ast.unparse(node)] += 1
                if name in {'__import__', 'importlib.import_module'} and node.args and isinstance(node.args[0], ast.Constant) and isinstance(node.args[0].value, str):
                    names = [node.args[0].value]
        for name in names:
            if name == 'tests' or name.startswith(('tests.', 'v1.tests.', 'v2.')) or name in {'v1.tests', 'v2'}:
                errors.append(f"{path}:{getattr(node, 'lineno', 0)}: runtime cannot depend on {name}")
    return loaders, errors


def module_name(relative: str) -> str | None:
    parts = list(Path(relative).with_suffix('').parts)
    if parts[:2] == ['shared', 'bijux-docs']:
        parts = ['bijux_mkdocs', *parts[2:]]
    else:
        parts = ['v1', *parts]
    if not all(part.isidentifier() for part in parts):
        return None
    if parts[-1] == '__init__':
        parts.pop()
    return '.'.join(parts)


def import_graph(root: Path, files: dict[str, Path]) -> dict[str, set[str]]:
    """Resolve static imports in ordinary Python packages, including relative imports."""
    modules: dict[str, tuple[str, Path]] = {}
    for relative, path in files.items():
        name = module_name(relative)
        if name is not None:
            modules[name] = (relative, path)
    graph: dict[str, set[str]] = {name: set() for name in modules}
    for name, (_, path) in modules.items():
        package = name if path.name == '__init__.py' else name.rpartition('.')[0]
        for node in ast.walk(ast.parse(path.read_text(encoding='utf-8'), filename=str(path))):
            if isinstance(node, ast.Import):
                graph[name].update(alias.name for alias in node.names if alias.name in modules)
            elif isinstance(node, ast.ImportFrom):
                try:
                    base = importlib.util.resolve_name('.' * node.level + (node.module or ''), package) if node.level else (node.module or '')
                except (ImportError, ValueError):
                    continue
                graph[name].update(base + '.' + alias.name for alias in node.names if base + '.' + alias.name in modules)
                if node.module and base in modules:
                    graph[name].add(base)
    return graph


def dependency_errors(root: Path, files: dict[str, Path], declared: dict) -> list[str]:
    graph = import_graph(root, files)
    errors: list[str] = []
    names: dict[str, str] = {}
    for relative in files:
        name = module_name(relative)
        if name is not None:
            names[name] = relative
    prohibited = {'configuration': {'provider', 'release'}, 'rendering': {'provider', 'release'},
                  'verification': {'provider', 'release'}}
    for name, dependencies in graph.items():
        owner = declared[names[name]]['role']
        for dependency in dependencies:
            target = declared[names[dependency]]['role']
            if target in prohibited.get(owner, set()):
                errors.append(f'{names[name]}: {owner} cannot import {target}: {names[dependency]}')
    visited: set[str] = set()
    active: list[str] = []
    def visit(name: str) -> None:
        if name in active:
            errors.append('runtime import cycle: ' + ' -> '.join(active[active.index(name):] + [name]))
            return
        if name in visited:
            return
        active.append(name)
        for dependency in sorted(graph[name]):
            visit(dependency)
        active.pop()
        visited.add(name)
    for name in sorted(graph):
        visit(name)
    return errors


def validate(root: Path, policy: dict, today: date | None = None) -> list[str]:
    errors: list[str] = []
    if not isinstance(policy, dict) or set(policy) != {'schema', 'owner', 'review_by', 'modules'} or type(policy['schema']) is not int or policy['schema'] != 1 or policy['owner'] != 'bijux-ui' or not isinstance(policy['modules'], dict):
        return ['invalid module-boundary policy']
    try:
        if date.fromisoformat(policy['review_by']) < (today or date.today()):
            errors.append('module-boundary policy review date has expired')
    except (TypeError, ValueError):
        return ['invalid module-boundary review date']
    actual = {path.relative_to(root).as_posix(): path for path in runtime_files(root)}
    declared = policy['modules']
    for name in sorted(set(actual) ^ set(declared)):
        errors.append(f'{name}: runtime ownership is missing or stale')
    for name in sorted(set(actual) & set(declared)):
        if actual[name].is_symlink():
            errors.append(f'{name}: runtime modules cannot be symbolic links')
            continue
        record = declared[name]
        if not isinstance(record, dict) or not isinstance(record.get('loaders'), dict):
            errors.append(f'{name}: invalid runtime ownership record')
            continue
        expected_fields = {'role', 'loaders'} | ({'loader_review'} if record['loaders'] else set())
        if set(record) != expected_fields or record.get('role') not in ROLES:
            errors.append(f'{name}: invalid runtime ownership record')
            continue
        if record['loaders']:
            review = record['loader_review']
            if (not isinstance(review, dict) or set(review) != {'owner', 'reason', 'remove_when', 'review_by'}
                    or review.get('owner') != 'bijux-ui'
                    or any(not isinstance(review.get(key), str) or not review[key].strip() for key in ('reason', 'remove_when'))):
                errors.append(f'{name}: dynamic loader review is incomplete')
                continue
            try:
                if date.fromisoformat(review['review_by']) < (today or date.today()):
                    errors.append(f'{name}: dynamic loader review has expired')
            except (TypeError, ValueError):
                errors.append(f'{name}: dynamic loader review date is invalid')
        try:
            loaders, violations = inspect(actual[name])
        except (OSError, SyntaxError, UnicodeError) as error:
            errors.append(f'{name}: cannot parse runtime module: {error}')
            continue
        errors.extend(violations)
        if dict(loaders) != record['loaders']:
            errors.append(f'{name}: dynamic loader inventory differs: observed {dict(loaders)!r}')
    if not errors:
        errors.extend(dependency_errors(root, actual, declared))
    return errors


def validate_shell_resources(root: Path, policy: dict) -> list[str]:
    """Reject missing, unclassified or colliding shell sources and destinations."""
    if not isinstance(policy, dict) or set(policy) != {'schema', 'resources'} or type(policy['schema']) is not int or policy['schema'] != 1 or not isinstance(policy['resources'], dict):
        return ['invalid shell resource policy']
    actual: set[str] = set()
    errors: list[str] = []
    for name in ('assets', 'partials', 'scripts', 'styles'):
        directory = root / name
        if not directory.is_dir() or directory.is_symlink():
            errors.append(f'{name}: shell resource directory is missing or linked')
            continue
        for path in directory.rglob('*'):
            if path.is_symlink():
                errors.append(f'{path.relative_to(root)}: shell resources cannot be symbolic links')
            elif path.is_file() and path.name != 'README.md':
                actual.add(path.relative_to(root).as_posix())
    resources = policy['resources']
    for name in sorted(actual ^ set(resources)):
        errors.append(f'{name}: shell resource ownership is missing or stale')
    destinations: dict[str, str] = {}
    for name, record in resources.items():
        if (not isinstance(name, str) or not isinstance(record, dict) or set(record) != {'owner', 'destination'}
                or record.get('owner') not in {'bijux-ui', 'third-party'}
                or not isinstance(record.get('destination'), str)):
            errors.append(f'{name}: invalid shell resource ownership')
            continue
        expected_owner = 'third-party' if '/vendor/' in name or 'material-search.' in name else 'bijux-ui'
        if record['owner'] != expected_owner:
            errors.append(f'{name}: shell resource owner differs from its custody')
        target = record['destination']
        if (not target or target.startswith('/') or any(part in ('', '.', '..') for part in target.split('/'))):
            errors.append(f'{name}: invalid shell resource destination')
        elif target in destinations:
            errors.append(f'{name}: shell destination is also owned by {destinations[target]}')
        else:
            destinations[target] = name
    return errors


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--root', type=Path, default=ROOT)
    parser.add_argument('--policy', type=Path, default=POLICY)
    args = parser.parse_args()
    errors = validate(args.root, json.loads(args.policy.read_text()))
    shell_policy = POLICY.with_name('shell-resources.json')
    errors.extend(validate_shell_resources(args.root / 'shared/bijux-docs', json.loads(shell_policy.read_text())))
    if errors:
        raise SystemExit('\n'.join(errors))
    print('MkDocs module ownership and dynamic loader inventory passed')


if __name__ == '__main__':
    main()
