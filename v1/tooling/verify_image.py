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
    parser.add_argument('--bundled', action='store_true', help='exercise the image-side bundled-shell build interface')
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
        content = '# Consumer\n\nA local documentation page.\n'
        config = f'site_name: Consumer\nsite_url: {site_url}\ntheme:\n  name: material\n'
        if args.bundled:
            (source / 'overrides/partials').mkdir(parents=True)
            (source / 'overrides/partials/site-head.html').write_text('<meta name="consumer-override" content="permitted">\n')
            (source / 'docs/consumer.css').write_text('.consumer-extension { color: inherit; }\n')
            content += '\n```mermaid\nflowchart LR\n  accTitle: Consumer route\n  accDescr: An overview leads to a guide.\n  Overview --> Guide\n```\n'
            config += ('  custom_dir: overrides\nextra_css:\n  - consumer.css\nmarkdown_extensions:\n'
                       '  - pymdownx.superfences:\n      custom_fences:\n        - name: mermaid\n          class: bijux-diagram\n'
                       '          format: !!python/name:pymdownx.superfences.fence_code_format\n')
        (source / 'docs' / 'index.md').write_text(content, encoding='utf-8')
        (source / 'mkdocs.yml').write_text(config, encoding='utf-8')
        output = fixture / f'{name}-output'
        output.mkdir(mode=0o777)
        output.chmod(0o777)
        command = ['docker', 'run', '--rm', '--network', 'none', '--read-only', '--tmpfs', '/tmp:rw,noexec,nosuid,nodev',
                   '-v', f'{source}:/workspace:ro', '-v', f'{output}:/output']
        if args.bundled:
            scratch = repository / 'artifacts/mkdocs-image-scratch' / fixture.name / f'{name}-scratch'
            scratch.mkdir(parents=True, mode=0o777)
            scratch.chmod(0o777)
            command += ['-v', f'{scratch}:/scratch', '--entrypoint', 'python', image['Id'], '/opt/bijux-ui/build_consumer.py',
                        '--input', '/workspace', '--output', '/output/site', '--scratch', '/scratch']
        else:
            command += [image['Id'], 'build', '--strict', '--site-dir', '/output/site']
        run = subprocess.run(command, capture_output=True, text=True)
        (fixture / f'{name}.log').write_text(run.stdout + run.stderr, encoding='utf-8')
        if run.returncode != 0:
            raise RuntimeError(f'{name} build failed; inspect {fixture / (name + ".log")}')
        html = (output / 'site' / 'index.html').read_text(encoding='utf-8')
        if 'A local documentation page.' not in html or site_url not in html:
            raise RuntimeError(f'{name} output lacks the expected content or canonical URL')
        if args.bundled:
            if not all(value in html for value in ['data-bijux-header-contract=', 'consumer-override', 'consumer.css', 'bijux-diagram']):
                raise RuntimeError('bundled shell, permitted override, authored asset or diagram source is missing')
            receipt = json.loads(run.stdout)
            (output / 'receipt.json').write_text(json.dumps(receipt))
            if not all(key in receipt['output'] for key in ['assets/styles/extra.css', 'assets/javascripts/mermaid-init.js']):
                raise RuntimeError('bundled assets are missing from the output inventory')
            check = command + ['--check', '/output/receipt.json']
            valid = subprocess.run(check, capture_output=True, text=True)
            (fixture / f'{name}-check.log').write_text(valid.stdout + valid.stderr)
            if valid.returncode:
                raise RuntimeError('fresh bundled output failed its byte check')
            (source / 'docs/index.md').write_text(content + '\nChanged after rendering.\n')
            stale = subprocess.run(check, capture_output=True, text=True)
            (fixture / f'{name}-stale.log').write_text(stale.stdout + stale.stderr)
            if stale.returncode == 0:
                raise RuntimeError('stale authored input was accepted')
            (source / 'docs/index.md').write_text(content)
    print(json.dumps({'image': image['Id'], 'requested_image': args.image, 'platform': f"{image['Os']}/{image['Architecture']}", 'user': image['Config']['User'], 'bundled_interface': args.bundled, 'evidence': str(fixture)}))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
