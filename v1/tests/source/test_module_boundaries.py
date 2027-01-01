"""Exercise the MkDocs source boundary checker on independent fixtures."""
import importlib.util
import tempfile
import unittest
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / 'tooling/quality/module_boundaries.py'
SPEC = importlib.util.spec_from_file_location('module_boundaries', SOURCE)
BOUNDARIES = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(BOUNDARIES)


class ModuleBoundaryTests(unittest.TestCase):
    def setUp(self):
        parent = ROOT.parent / 'artifacts/v1/module-boundary-tests'
        parent.mkdir(parents=True, exist_ok=True)
        self.directory = tempfile.TemporaryDirectory(dir=parent)
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name)
        self.module = self.root / 'configuration' / 'shell.py'
        self.module.parent.mkdir()
        self.module.write_text('import json\n')
        self.policy = {'schema': 1, 'owner': 'bijux-ui', 'review_by': '2028-01-01',
                       'modules': {'configuration/shell.py': {'role': 'configuration', 'loaders': {}}}}

    def check(self):
        return BOUNDARIES.validate(self.root, self.policy, today=date(2027, 1, 1))

    def test_known_module_passes_and_added_or_renamed_module_is_visible(self):
        self.assertEqual(self.check(), [])
        target = self.root / 'payload.txt'
        target.write_text('import json\n')
        self.module.unlink()
        self.module.symlink_to(target)
        self.assertTrue(any('symbolic links' in error for error in self.check()))
        self.module.unlink()
        self.module.write_text('import json\n')
        self.module.rename(self.module.with_name('renamed.py'))
        errors = self.check()
        self.assertTrue(any('shell.py' in error for error in errors))
        self.assertTrue(any('renamed.py' in error for error in errors))

    def test_runtime_cannot_import_tests_or_node_line(self):
        for source in ('from v1.tests.fixture import value\n', 'import v2.renderer\n',
                       "import importlib\nimportlib.import_module('v1.tests.fixture')\n",
                       "from importlib import import_module as load\nload('v2.renderer')\n"):
            with self.subTest(source=source):
                self.module.write_text(source)
                self.assertTrue(any('cannot depend on' in error for error in self.check()))

    def test_new_dynamic_loader_and_changed_count_are_reported(self):
        self.module.write_text("exec('pass')\n")
        self.assertTrue(any('dynamic loader' in error for error in self.check()))
        record = self.policy['modules']['configuration/shell.py']
        record['loaders'] = {"exec('pass')": 1}
        self.assertTrue(any('ownership record' in error for error in self.check()))
        record['loader_review'] = {'owner': 'bijux-ui', 'reason': 'admitted fixture loader',
                                   'remove_when': 'fixture uses a normal import', 'review_by': '2028-01-01'}
        self.assertEqual(self.check(), [])
        record['loader_review']['review_by'] = '2026-12-31'
        self.assertTrue(any('expired' in error for error in self.check()))
        record['loader_review']['review_by'] = '2028-01-01'
        self.module.write_text("exec('other')\n")
        self.assertTrue(any('dynamic loader' in error for error in self.check()))
        self.module.write_text("from builtins import exec as run\nrun('pass')\n")
        self.assertTrue(any('dynamic loader' in error for error in self.check()))
        self.module.write_text("exec('pass')\nexec('pass')\n")
        self.assertTrue(any('dynamic loader' in error for error in self.check()))

    def test_static_package_import_cycle_is_reported(self):
        other = self.module.with_name('other.py')
        self.module.write_text('from . import other\n')
        other.write_text('from . import shell\n')
        self.policy['modules']['configuration/other.py'] = {'role': 'configuration', 'loaders': {}}
        self.assertTrue(any('import cycle' in error for error in self.check()))
        other.write_text('import json\n')
        self.assertEqual(self.check(), [])

    def test_configuration_cannot_depend_on_release_adapter(self):
        release = self.root / 'release' / 'publish.py'
        release.parent.mkdir()
        release.write_text('import json\n')
        self.policy['modules']['release/publish.py'] = {'role': 'release', 'loaders': {}}
        self.module.write_text('from v1.release import publish\n')
        self.assertTrue(any('configuration cannot import release' in error for error in self.check()))

    def test_installed_bundle_names_participate_in_direction_and_cycle_checks(self):
        bundle = self.root / 'shared/bijux-docs/security'
        bundle.mkdir(parents=True)
        core, provider = bundle / 'core.py', bundle / 'provider.py'
        core.write_text('from . import provider\n')
        provider.write_text('import json\n')
        self.policy['modules']['shared/bijux-docs/security/core.py'] = {'role': 'rendering', 'loaders': {}}
        self.policy['modules']['shared/bijux-docs/security/provider.py'] = {'role': 'provider', 'loaders': {}}
        self.assertTrue(any('rendering cannot import provider' in error for error in self.check()))
        self.policy['modules']['shared/bijux-docs/security/provider.py']['role'] = 'rendering'
        provider.write_text('from . import core\n')
        self.assertTrue(any('import cycle' in error for error in self.check()))
        provider.write_text('import json\n')
        self.assertEqual(self.check(), [])

    def test_shell_resource_inventory_refuses_orphans_collisions_and_wrong_owner(self):
        for name in ('assets', 'partials', 'scripts', 'styles'):
            (self.root / name).mkdir(exist_ok=True)
        one = self.root / 'styles/theme.css'
        one.write_text('body {}')
        policy = {'schema': 1, 'resources': {'styles/theme.css': {'owner': 'bijux-ui', 'destination': 'assets/styles/theme.css'}}}
        self.assertEqual(BOUNDARIES.validate_shell_resources(self.root, policy), [])
        orphan = self.root / 'styles/other.css'
        orphan.write_text('body {}')
        self.assertTrue(any('ownership' in error for error in BOUNDARIES.validate_shell_resources(self.root, policy)))
        policy['resources']['styles/other.css'] = {'owner': 'bijux-ui', 'destination': 'assets/styles/theme.css'}
        self.assertTrue(any('also owned' in error for error in BOUNDARIES.validate_shell_resources(self.root, policy)))
        policy['resources']['styles/other.css'] = {'owner': 'third-party', 'destination': 'assets/styles/other.css'}
        self.assertTrue(any('custody' in error for error in BOUNDARIES.validate_shell_resources(self.root, policy)))
        orphan.unlink()
        orphan.symlink_to(one)
        self.assertTrue(any('symbolic links' in error for error in BOUNDARIES.validate_shell_resources(self.root, policy)))

    def test_expired_or_invalid_policy_and_invalid_python_fail(self):
        self.policy['review_by'] = '2026-12-31'
        self.assertTrue(any('expired' in error for error in self.check()))
        self.policy['review_by'] = '2028-01-01'
        self.policy['modules']['configuration/shell.py']['role'] = 'unknown'
        self.assertTrue(any('ownership record' in error for error in self.check()))
        self.policy['modules']['configuration/shell.py']['role'] = 'configuration'
        self.module.write_text('def invalid(:\n')
        self.assertTrue(any('cannot parse' in error for error in self.check()))


if __name__ == '__main__':
    unittest.main()
