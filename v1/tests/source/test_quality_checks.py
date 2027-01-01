"""Exercise scoped, expiring quality exceptions without invoking a provider."""
from datetime import date
from pathlib import Path
import tempfile
import unittest

from v1.tooling.quality import check


class QualityCheckTests(unittest.TestCase):
    def setUp(self):
        parent = check.ROOT / 'artifacts/v1/quality-exception-tests'
        parent.mkdir(parents=True, exist_ok=True)
        self.directory = tempfile.TemporaryDirectory(dir=parent)
        self.addCleanup(self.directory.cleanup)
        self.path = Path(self.directory.name) / 'fixture.py'
        self.path.write_text('import unused\n')
        relative = self.path.relative_to(check.ROOT).as_posix()
        self.finding = {'filename': str(self.path), 'code': 'F401', 'location': {'row': 1}, 'message': 'unused import'}
        self.row = {'path': relative, 'code': 'F401', 'source': 'import unused', 'message': 'unused import',
                    'owner': 'bijux-ui', 'reason': 'existing reviewed fixture', 'remove_when': 'fixture is removed',
                    'review_by': '2028-01-01'}
        self.policy = {'schema': 1, 'exceptions': [self.row]}

    def test_exact_exception_is_accepted_but_new_and_resolved_findings_fail(self):
        check.reconcile_ruff([self.finding], self.policy, today=date(2027, 1, 1))
        with self.assertRaisesRegex(ValueError, 'resolved'):
            check.reconcile_ruff([], self.policy, today=date(2027, 1, 1))
        with self.assertRaisesRegex(ValueError, 'new'):
            check.reconcile_ruff([self.finding, self.finding], self.policy, today=date(2027, 1, 1))

    def test_expired_unowned_and_incomplete_exceptions_fail(self):
        for field, value in [('review_by', '2026-12-31'), ('owner', 'other'), ('reason', '')]:
            with self.subTest(field=field):
                policy = {'schema': 1, 'exceptions': [{**self.row, field: value}]}
                with self.assertRaises(ValueError):
                    check.reconcile_ruff([self.finding], policy, today=date(2027, 1, 1))

    def test_changed_source_does_not_match_an_old_exception(self):
        self.path.write_text('import another\n')
        with self.assertRaisesRegex(ValueError, 'new'):
            check.reconcile_ruff([self.finding], self.policy, today=date(2027, 1, 1))


if __name__ == '__main__':
    unittest.main()
