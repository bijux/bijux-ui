"""Verify independent custody of compiled scientific claim inputs."""
import copy
import hashlib
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch


ROOT = Path(__file__).resolve().parents[3]


def load(name):
    spec = importlib.util.spec_from_file_location(
        name, ROOT / 'shared/bijux-docs/security' / (name + '.py'))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


compiled = load('compiled_scientific_downloads')
capabilities = load('producer_capabilities')


class CompiledScientificClaims(unittest.TestCase):
    def test_claim_inputs_are_bound_to_committed_sources(self):
        artifacts = ROOT / 'artifacts/qualification/scientific-claims'
        artifacts.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=artifacts) as directory:
            root = Path(directory)
            def write(name, content):
                path = root / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes(content)
            def sha(content):
                return hashlib.sha256(content).hexdigest()
            for name in compiled.CLAIM_INPUTS.values():
                write(name, b'reviewed source')
            result = json.dumps({'taxa': ['Betula', 'Ulmus'],
                'common_field_cover_admitted': False, 'historical_reproduction_claimed': False,
                'uncertainty_evaluated': False, 'groups': [{'window_cal_bp': [0, 1],
                    'status': 'computed', 'solver': {'converged': True},
                    'sites': [{'core': 'BOKE'}, {'core': 'BUS'}],
                    'geometry_correct_then_pool': {'cover': [0.4, 0.6]},
                    'common_cover_fit': {'cover': [0.3, 0.7]}}]}).encode()
            write(compiled.COMMON_RESULT, result)
            write(compiled.COMMON_NOTE, b'All 1 fits converged under the declared score/count-balance policies.\n'
                  b'the largest cover difference is 0.10000000, or 10.000000 percentage points on\n'
                  b'this two-taxon axis.')
            frame = b'reviewed frame'
            deck = b'\\begin{frame}{Two basins: a common two-taxon cover is a testable assumption}' + frame + b'\\end{frame}'
            write(compiled.CLAIM_INPUTS['deck'], deck)
            inputs = {key: sha((root / name).read_bytes()) for key, name in compiled.CLAIM_INPUTS.items()}
            receipt = {'schema_version': 'southern-sweden-claim.v1', 'source_revision': 'a' * 40,
                       'scientific_pdf_sha256': 'b' * 64, 'unit': 'percentage points',
                       'denominator': 9, 'scope': 'rounded printed region/taxon labels',
                       'rounding': 'nearest hundredth, ties to even', 'input_sha256': inputs}
            manifest = {'deck_build': {'source_revision': 'a' * 40, 'claim_checks': receipt},
                        'files': [{'path': 'presentation/scientific-evidence.pdf', 'sha256': 'b' * 64}]}
            paths = sorted(set(compiled.CLAIM_INPUTS.values()) | {compiled.COMMON_RESULT, compiled.COMMON_NOTE})
            committed = {name: (root / name).read_bytes() for name in paths}
            def blobs(_root, _head, requested, _require):
                return ({name: committed[name] for name in requested}, {name: b'100644' for name in requested})
            with patch.object(compiled, 'COMMON_RESULT_SHA256', sha(result)), patch.object(compiled, 'COMMON_FRAME_SHA256', sha(frame)):
                def capture(item):
                    return compiled.claim_sources(root, item, capabilities.regular,
                        capabilities.require, capabilities.digest, blobs, 'c' * 40)
                self.assertEqual({row['path'] for row in capture(manifest)}, set(paths))
                bad = copy.deepcopy(manifest)
                bad['deck_build']['claim_checks']['denominator'] = 10
                with self.assertRaises(ValueError):
                    capture(bad)
                write(compiled.COMMON_NOTE, b'changed after commit')
                with self.assertRaises(ValueError):
                    capture(manifest)


if __name__ == '__main__':
    unittest.main()
