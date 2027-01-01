"""Bind current compiled decks without reviving historical source inventories."""
from pathlib import Path
from decimal import Decimal, ROUND_HALF_EVEN
import json
import re

HELPER = 'configs/docs/publication/deck_build.py'
HELPER_SHA256 = '06872a6ac4a9fe1d716dcf53c09a4516a4ff4d382537b8f53d10e391138675c4'
CLAIM_HELPER_SHA256 = 'f75ef336a14a9ed6f44ec450e46c0c3780a526e991962967cbcd43897c87e51f'
DECKS = ('big-picture', 'developer', 'scientific-evidence')
INPUTS = tuple(f'presentation/{name}.tex' for name in DECKS) + (
    'presentation/shared.tex', 'presentation/build.py',
)
FLAGS = ('-pdf', '-g', '-recorder', '-interaction=nonstopmode',
         '-halt-on-error', '-file-line-error')
CLAIM_INPUTS = {
    'labels': 'reports/science/vegetation-reference/southern-sweden-figure/printed-labels.csv',
    'result': 'reports/science/vegetation-reference/southern-sweden-figure/report.json',
    'checker': 'packages/bijux-pollenomics-dev/src/bijux_pollenomics_dev/essd_reproduction/published_figure_comparison.py',
    'report': 'reports/science/southern-sweden-validation-paper.md',
    'deck': 'presentation/scientific-evidence.tex',
}
COMMON_RESULT = 'reports/science/pollen-reconstruction/common-cover/report.json'
COMMON_NOTE = 'reports/science/model-use.md'
COMMON_RESULT_SHA256 = 'd2564463269ff7be389c5e318d5884ece9c7a6f3b7432b1a90daabd0820dcf9f'
COMMON_FRAME_SHA256 = 'fcc2ba0937eb9643420b53eee00995ab3ca606afe7bb58e2da17ad32c66488b7'


def claim_sources(root, manifest, regular, require, digest, _blobs, head):
    """Independently bind the finite claim receipt and common-cover evidence."""
    build = manifest['deck_build']
    receipt = build.get('claim_checks')
    fields = {'schema_version', 'source_revision', 'scientific_pdf_sha256',
              'unit', 'denominator', 'scope', 'rounding', 'input_sha256'}
    scientific = [row for row in manifest['files'] if row['path'] == 'presentation/scientific-evidence.pdf']
    require(isinstance(receipt, dict) and set(receipt) == fields
            and receipt['schema_version'] == 'southern-sweden-claim.v1'
            and receipt['source_revision'] == build['source_revision'] and len(scientific) == 1
            and receipt['scientific_pdf_sha256'] == scientific[0]['sha256']
            and receipt['unit'] == 'percentage points' and type(receipt['denominator']) is int
            and receipt['denominator'] == 9 and receipt['scope'] == 'rounded printed region/taxon labels'
            and receipt['rounding'] == 'nearest hundredth, ties to even'
            and isinstance(receipt['input_sha256'], dict) and set(receipt['input_sha256']) == set(CLAIM_INPUTS),
            'Compiled decks: scientific claim receipt differs')
    paths = sorted(set(CLAIM_INPUTS.values()) | {COMMON_RESULT, COMMON_NOTE})
    committed, modes = _blobs(root, head, paths, require)
    bodies = {}
    for name in paths:
        path = root / name
        body = regular(root, path)
        mode = b'100755' if path.stat().st_mode & 0o100 else b'100644'
        require(committed[name] == body and modes[name] == mode,
                'Compiled decks: scientific claim source differs from committed bytes')
        bodies[name] = body
    for key, name in CLAIM_INPUTS.items():
        require(digest(bodies[name]) == receipt['input_sha256'][key],
                'Compiled decks: scientific claim input differs')
    require(digest(bodies[COMMON_RESULT]) == COMMON_RESULT_SHA256,
            'Compiled decks: common-cover result differs')
    result = json.loads(bodies[COMMON_RESULT], parse_float=Decimal)
    groups = result['groups']
    require(result['taxa'] == ['Betula', 'Ulmus'] and result['common_field_cover_admitted'] is False
            and result['historical_reproduction_claimed'] is False and result['uncertainty_evaluated'] is False
            and len(groups) == len({tuple(group['window_cal_bp']) for group in groups})
            and all(group['status'] == 'computed' and group['solver']['converged'] is True
                    and [site['core'] for site in group['sites']] == ['BOKE', 'BUS'] for group in groups),
            'Compiled decks: common-cover scope differs')
    maximum = max(abs(before - after) for group in groups for before, after in zip(
        group['geometry_correct_then_pool']['cover'], group['common_cover_fit']['cover'], strict=True))
    fraction = maximum.quantize(Decimal('0.00000001'), rounding=ROUND_HALF_EVEN)
    points = (100 * maximum).quantize(Decimal('0.000001'), rounding=ROUND_HALF_EVEN)
    note = bodies[COMMON_NOTE].decode()
    require(note.count(f'All {len(groups)} fits converged under the declared score/count-balance policies.\n') == 1
            and note.count(f'the largest cover difference is {fraction}, or {points} percentage points on\nthis two-taxon axis.') == 1,
            'Compiled decks: common-cover reader claim differs')
    marker = r'\begin{frame}{Two basins: a common two-taxon cover is a testable assumption}'
    frames = bodies[CLAIM_INPUTS['deck']].decode().split(marker)
    frame, end, _ = frames[-1].partition(r'\end{frame}')
    require(len(frames) == 2 and bool(end)
            and digest(frame.encode()) == COMMON_FRAME_SHA256,
            'Compiled decks: common-cover presentation frame differs')
    return [{'path': name, 'sha256': digest(bodies[name])} for name in paths]


def capture(hook, root, regular, require, digest, _blobs, _git):
    """Independently verify Git inputs before the reviewed hook executes its helper."""
    root = Path(root)
    helper = regular(root, root / HELPER)
    helper_digest = digest(helper)
    require(helper_digest in {HELPER_SHA256, CLAIM_HELPER_SHA256},
            'Compiled decks: source helper differs from reviewed recipe')
    head = _git(root, 'rev-parse', '--verify', 'HEAD').decode().strip()
    values, modes = _blobs(root, head, [HELPER], require)
    mode = b'100755' if (root / HELPER).stat().st_mode & 0o100 else b'100644'
    require(values[HELPER] == helper and modes[HELPER] == mode,
            'Compiled decks: helper differs from committed source')
    raw = regular(root, root / hook.MANIFEST)
    def pairs(items):
        result = {}
        for key, value in items:
            require(key not in result, 'Compiled decks: duplicate manifest key')
            result[key] = value
        return result
    manifest = json.loads(raw, object_pairs_hook=pairs)
    build = manifest.get('deck_build')
    require(isinstance(build, dict)
            and build.get('schema_version') in {'git-compiled-deck-inputs.v1', 'git-compiled-deck-inputs.v2'}
            and set(build) == ({'schema_version', 'source_revision', 'source_date_epoch', 'inputs', 'compilers'}
                               | ({'claim_checks'} if build['schema_version'] == 'git-compiled-deck-inputs.v2' else set()))
            and (build['schema_version'] != 'git-compiled-deck-inputs.v2' or helper_digest == CLAIM_HELPER_SHA256)
            and isinstance(build['source_revision'], str)
            and re.fullmatch('[0-9a-f]{40}', build['source_revision']) is not None
            and type(build['source_date_epoch']) is int and build['source_date_epoch'] >= 0
            and build['inputs'] == list(INPUTS)
            and isinstance(build['compilers'], list) and len(build['compilers']) == 3,
            'Compiled decks: exact current build identity required')
    for name, row in zip(DECKS, build['compilers']):
        require(isinstance(row, dict) and set(row) == {'deck', 'argv', 'actual_exit'}
                and row['deck'] == name and type(row['actual_exit']) is int and row['actual_exit'] == 0
                and row['argv'] == ['latexmk', *FLAGS, f'-outdir=artifacts/jobs/presentation/{name}', f'presentation/{name}.tex'],
                'Compiled decks: compiler completion or command differs')
    stale = {'presentation/source-lock.json', 'presentation/retained-source-context.json',
             'presentation/retained-build-source-context.json', 'presentation/current-build-export-context.json',
             'configs/docs/publication/deck_exports.py'}
    require(isinstance(manifest.get('inputs'), dict) and not stale.intersection(manifest['inputs']),
            'Compiled decks: historical inventory cannot identify current compilation')
    require(isinstance(manifest.get('files'), list), 'Compiled decks: export rows required')
    rows = [row for row in manifest['files'] if isinstance(row, dict)
            and isinstance(row.get('path'), str) and row['path'].startswith('presentation/')]
    require(len(rows) == 3 and {row['path'] for row in rows} == {f'presentation/{name}.pdf' for name in DECKS}
            and all('source_sha256' not in row for row in rows),
            'Compiled decks: current exports cannot claim historical source hashes')
    revision = build['source_revision']
    _git(root, 'merge-base', '--is-ancestor', revision, 'HEAD')
    require(int(_git(root, 'show', '-s', '--format=%ct', revision)) == build['source_date_epoch'],
            'Compiled decks: source date epoch differs')
    original, _ = _blobs(root, revision, list(INPUTS), require)
    current, modes = _blobs(root, head, list(INPUTS), require)
    for name in INPUTS:
        mode = b'100755' if (root / name).stat().st_mode & 0o100 else b'100644'
        require(original[name] == current[name] == regular(root, root / name) and mode == modes[name],
                'Compiled decks: compiled input bytes or mode changed')
    expected = {'context': build, 'current_inputs': [{'path': name, 'source_revision': revision} for name in INPUTS]}
    require(hook.retained_deck_sources(root) == expected,
            'Compiled decks: callback differs from independent Git capture')
    claim_inputs = (claim_sources(root, manifest, regular, require, digest, _blobs, head)
                    if build['schema_version'] == 'git-compiled-deck-inputs.v2' else [])
    require(_git(root, 'rev-parse', '--verify', 'HEAD').decode().strip() == head
            and regular(root, root / hook.MANIFEST) == raw and regular(root, root / HELPER) == helper
            and all(regular(root, root / name) == original[name] for name in INPUTS)
            and all(digest(regular(root, root / row['path'])) == row['sha256'] for row in claim_inputs),
            'Compiled decks: consumed sources changed during capture')
    if claim_inputs:
        expected['claim_inputs'] = claim_inputs
    return expected
