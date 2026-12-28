#!/usr/bin/env python3
"""Exercise a local MkDocs image against isolated offline consumers."""
from __future__ import annotations

import argparse
import json
from pathlib import Path
import subprocess
import tempfile


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('image', help='local image reference to verify')
    args = parser.parse_args()
    repository = Path(__file__).resolve().parents[2]
    artifacts = repository / 'artifacts' / 'mkdocs-image-verification'
    artifacts.mkdir(parents=True, exist_ok=True)
    fixture = Path(tempfile.mkdtemp(prefix='consumer-', dir=artifacts)).resolve()
    inspect = subprocess.run(['docker', 'image', 'inspect', args.image], check=True, capture_output=True, text=True)
    image = json.loads(inspect.stdout)[0]
    user = str(image['Config'].get('User') or '').split(':', 1)[0]
    if user in ('', '0', 'root'):
        raise RuntimeError('image must default to a non-root user')
    if image['Config'].get('Entrypoint') != ['python', '-m', 'mkdocs']:
        raise RuntimeError('unexpected MkDocs entrypoint')
    for name, site_url in [('root', 'https://example.invalid/'), ('nested', 'https://example.invalid/preview/')]:
        source = fixture / name
        (source / 'docs').mkdir(parents=True)
        (source / 'docs' / 'index.md').write_text('# Consumer\n\nA local documentation page.\n', encoding='utf-8')
        (source / 'mkdocs.yml').write_text(f'site_name: Consumer\nsite_url: {site_url}\ntheme:\n  name: material\n', encoding='utf-8')
        output = fixture / f'{name}-output'
        output.mkdir(mode=0o777)
        output.chmod(0o777)
        run = subprocess.run(['docker', 'run', '--rm', '--network', 'none', '--read-only', '--tmpfs', '/tmp:rw,noexec,nosuid,nodev',
            '-v', f'{source}:/workspace:ro', '-v', f'{output}:/output', image['Id'], 'build', '--strict', '--site-dir', '/output/site'], capture_output=True, text=True)
        (fixture / f'{name}.log').write_text(run.stdout + run.stderr, encoding='utf-8')
        if run.returncode != 0:
            raise RuntimeError(f'{name} build failed; inspect {fixture / (name + ".log")}')
        html = (output / 'site' / 'index.html').read_text(encoding='utf-8')
        if 'A local documentation page.' not in html or site_url not in html:
            raise RuntimeError(f'{name} output lacks the expected content or canonical URL')
    print(json.dumps({'image': image['Id'], 'requested_image': args.image, 'platform': f"{image['Os']}/{image['Architecture']}", 'user': image['Config']['User'], 'evidence': str(fixture)}))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
