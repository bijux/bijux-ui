"""Pull public immutable images with an explicitly credential-free client."""
from __future__ import annotations

import json
import os
from pathlib import Path
import subprocess
import tempfile

from . import contracts
from .admission import require


def anonymous(reference: str, artifacts: Path) -> dict:
    require(reference.startswith(contracts.IMAGE + '@')
            and bool(contracts.DIGEST.fullmatch(reference.removeprefix(contracts.IMAGE + '@'))), 'public image digest is invalid')
    artifacts.mkdir(parents=True, exist_ok=True)
    directory = Path(tempfile.mkdtemp(prefix='anonymous-client-', dir=artifacts))
    # An explicit empty registry record also disables automatic credential-store discovery.
    (directory / 'config.json').write_text(json.dumps({'auths': {'ghcr.io': {}}}))
    environment = {**os.environ, 'DOCKER_CONFIG': str(directory)}
    if not environment.get('DOCKER_HOST'):
        endpoint = subprocess.run(['docker', 'context', 'inspect', '--format', '{{.Endpoints.docker.Host}}'],
                                  capture_output=True, text=True, timeout=30, check=False)
        require(endpoint.returncode == 0, 'local Docker endpoint is unavailable')
        environment['DOCKER_HOST'] = endpoint.stdout.strip()
    require(environment['DOCKER_HOST'].startswith('unix://'), 'qualification requires a local Unix Docker endpoint')
    for name in ['DOCKER_CONTEXT', 'DOCKER_AUTH_CONFIG', 'REGISTRY_AUTH_FILE', 'GH_TOKEN', 'GITHUB_TOKEN']:
        environment.pop(name, None)
    output = subprocess.run(['docker', 'pull', '--platform', 'linux/amd64', reference], env=environment,
                            capture_output=True, timeout=180, check=False)
    (directory / 'pull.stdout').write_bytes(output.stdout)
    (directory / 'pull.stderr').write_bytes(output.stderr)
    require(output.returncode == 0, 'public anonymous image pull failed')
    return {'schema': 1, 'image': reference, 'platform': 'linux/amd64', 'validation': 'passed',
            'access': 'anonymous; explicit blank registry auth; no credential helper', 'evidence': str(directory)}
