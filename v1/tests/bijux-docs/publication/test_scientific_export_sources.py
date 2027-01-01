"""Verify that reviewed scientific export dependencies remain source-bound."""
import hashlib
import importlib.util
from pathlib import Path
import tempfile
import types
import unittest
from unittest.mock import patch


ROOT = Path(__file__).resolve().parents[3]
SPEC = importlib.util.spec_from_file_location(
    'scientific_export_capabilities',
    ROOT / 'shared/bijux-docs/security/producer_capabilities.py',
)
capabilities = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(capabilities)


class ScientificExportSources(unittest.TestCase):
    def test_compiled_verifier_binds_its_dependency_and_rejects_changes(self):
        artifacts = ROOT / 'artifacts/qualification/scientific-export-sources'
        artifacts.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=artifacts) as directory:
            root = Path(directory)
            verifier = root / capabilities.PDF_VERIFIER
            verifier.parent.mkdir(parents=True)
            verifier.write_bytes(b'reviewed verifier')
            dependency = root / 'producer/reader.py'
            dependency.parent.mkdir(parents=True)
            dependency.write_bytes(b'reviewed dependency')
            def digest(data):
                return hashlib.sha256(data).hexdigest()
            reviewed = {digest(verifier.read_bytes()): {
                'producer/reader.py': digest(dependency.read_bytes()),
            }}
            with patch.dict(capabilities.COMPILED_PDF_VERIFIER_SHA256, reviewed, clear=True):
                self.assertEqual(capabilities.scientific_export_sources(root, compiled=True),
                                 {capabilities.PDF_VERIFIER, 'producer/reader.py'})
                dependency.write_bytes(b'changed dependency')
                with self.assertRaises(ValueError):
                    capabilities.scientific_export_sources(root, compiled=True)
                verifier.write_bytes(b'unreviewed verifier')
                with self.assertRaises(ValueError):
                    capabilities.scientific_export_sources(root, compiled=True)

    def test_reader_refuses_an_overridden_loaded_callable(self):
        artifacts = ROOT / 'artifacts/qualification/scientific-export-sources'
        artifacts.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=artifacts) as directory:
            root = Path(directory)
            path = root / 'reader.py'
            path.write_text('def verify(value):\n    return value\n')
            module = types.ModuleType('reader')
            module.__file__ = str(path)
            exec(compile(path.read_bytes(), str(path), 'exec', dont_inherit=True), vars(module))
            with patch('importlib.import_module', return_value=module):
                capabilities.scientific_export_reader(root, 'reader.py')
                module.verify = lambda value: True
                with self.assertRaises(ValueError):
                    capabilities.scientific_export_reader(root, 'reader.py')


if __name__ == '__main__':
    unittest.main()
