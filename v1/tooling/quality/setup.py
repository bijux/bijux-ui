"""Install the pinned MkDocs quality tools into repository artifacts."""
from __future__ import annotations

import argparse
import hashlib
import os
from pathlib import Path
import platform
import shutil
import subprocess
import sys
import tarfile

ROOT = Path(__file__).resolve().parents[3]
QUALITY = Path(__file__).resolve().parent
ACTIONLINT = {
    ('Darwin', 'arm64'): ('darwin_arm64', 'aba9ced2dee8d27fecca3dc7feb1a7f9a52caefa1eb46f3271ea66b6e0e6953f'),
    ('Darwin', 'x86_64'): ('darwin_amd64', '5b44c3bc2255115c9b69e30efc0fecdf498fdb63c5d58e17084fd5f16324c644'),
    ('Linux', 'x86_64'): ('linux_amd64', '8aca8db96f1b94770f1b0d72b6dddcb1ebb8123cb3712530b08cc387b349a3d8'),
    ('Linux', 'aarch64'): ('linux_arm64', '325e971b6ba9bfa504672e29be93c24981eeb1c07576d730e9f7c8805afff0c6'),
}


def setup(tools: Path) -> None:
    if any(path.is_symlink() for path in (tools, *tools.parents)) or not tools.resolve().is_relative_to((ROOT / 'artifacts').resolve()):
        raise ValueError('quality tools must stay inside repository artifacts')
    tools.mkdir(parents=True, exist_ok=True)
    env = dict(os.environ, UV_CACHE_DIR=str(tools / 'uv-cache'), npm_config_cache=str(tools / 'npm-cache'))
    python = tools / 'python/bin/python'
    if not python.exists():
        subprocess.run([sys.executable, '-m', 'venv', '--without-pip', str(tools / 'python')], check=True, env=env)
    subprocess.run(['uv', 'pip', 'sync', '--require-hashes', '--python', str(python), str(QUALITY / 'requirements.lock')], check=True, env=env)
    javascript = tools / 'javascript'
    javascript.mkdir(exist_ok=True)
    for name in ('package.json', 'package-lock.json', 'eslint.config.mjs'):
        shutil.copyfile(QUALITY / 'javascript' / name, javascript / name)
    subprocess.run(['npm', 'ci', '--ignore-scripts', '--prefix', str(javascript)], check=True, env=env)
    platform_key = (platform.system(), platform.machine())
    if platform_key not in ACTIONLINT:
        raise ValueError('No pinned actionlint build for this platform: ' + repr(platform_key))
    suffix, expected = ACTIONLINT[platform_key]
    name = f'actionlint_1.7.12_{suffix}.tar.gz'
    archive = tools / name
    if archive.is_symlink():
        raise ValueError('actionlint archive cannot be a symbolic link')
    if not archive.exists() or hashlib.sha256(archive.read_bytes()).hexdigest() != expected:
        archive.unlink(missing_ok=True)
        subprocess.run(['gh', 'release', 'download', 'v1.7.12', '-R', 'rhysd/actionlint', '-p', name, '-D', str(tools)], check=True, env=env)
    if hashlib.sha256(archive.read_bytes()).hexdigest() != expected:
        raise ValueError('actionlint archive does not match its pinned digest')
    with tarfile.open(archive, 'r:gz') as tar:
        matches = [member for member in tar.getmembers() if member.name == 'actionlint']
        if len(matches) != 1 or not matches[0].isfile() or matches[0].size > 64 * 1024 * 1024:
            raise ValueError('actionlint archive has an invalid executable')
        stream = tar.extractfile(matches[0])
        if stream is None:
            raise ValueError('actionlint executable is unavailable')
        executable = tools / 'actionlint'
        executable.write_bytes(stream.read())
        executable.chmod(0o755)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--tools', type=Path, default=ROOT / 'artifacts/v1/quality')
    args = parser.parse_args()
    setup(args.tools)


if __name__ == '__main__':
    main()
