"""Keep supported-image records bound to the qualified promotion."""
import unittest
from unittest.mock import patch

from v1.tooling.distribution import support

SOURCE = 'a' * 40
IMAGE = 'ghcr.io/bijux/bijux-ui@sha256:' + 'b' * 64


class DistributionSupportTests(unittest.TestCase):
    def test_support_record_requires_the_exact_promoted_candidate_and_fallback(self):
        recovery = {'kind': 'source', 'source': 'c' * 40}
        verified = {'validation': 'passed', 'image': IMAGE, 'source': SOURCE, 'run': 7, 'attempt': 1,
                    'runtime': {'image_id': 'sha256:' + 'd' * 64}}
        promoted = {'schema': 1, 'line': 'mkdocs', 'image': IMAGE, 'source': SOURCE, 'run': 7, 'attempt': 1,
                    'tag': 'ghcr.io/bijux/bijux-ui:mkdocs-v1',
                    'qualification': 'limited-candidate', 'production_qualified': False, 'recovery': recovery,
                    'gnss': {'validation': 'passed', 'image': IMAGE, 'source': SOURCE, 'run': 7, 'attempt': 1,
                             'manifest_sha256': 'f' * 64}}
        run = {'id': 7, 'run_attempt': 1, 'head_sha': SOURCE, 'repository': {'id': 1494041149},
               'created_at': '2027-01-02T00:00:00Z'}
        with patch.object(support.release, 'native_attempt', return_value=(7, 1)), \
             patch.object(support.catalogue, 'first_release'), patch.object(support.release, 'advisory'), \
             patch.object(support.contracts, 'not_revoked'), patch.object(support.release, 'authorize'), \
             patch.object(support.attestation, 'verify'), patch.object(support.admission, 'read', return_value=run), \
             patch.object(support.runtime, 'expectation', return_value={'source': SOURCE}):
            result = support.prepare(SOURCE, IMAGE, verified, recovery, {}, promoted)
            self.assertTrue(result['production_qualified'])
            self.assertEqual(result['support_until'], '2028-01-02')
            self.assertEqual(result['support_attempt'], 1)
            for change in ({'source': 'e' * 40}, {'image': 'other'}, {'run': 8},
                           {'production_qualified': True}, {'recovery': {}}, {'gnss': {}}):
                with self.subTest(change=change), self.assertRaises(ValueError):
                    support.prepare(SOURCE, IMAGE, verified, recovery, {}, {**promoted, **change})
        with patch.object(support.release, 'native_attempt', return_value=(7, 2)), \
             patch.object(support.catalogue, 'first_release'), patch.object(support.release, 'advisory'), \
             patch.object(support.contracts, 'not_revoked'), patch.object(support.release, 'authorize'), \
             patch.object(support.attestation, 'verify'), patch.object(support.admission, 'read', return_value={**run, 'run_attempt': 2}), \
             patch.object(support.runtime, 'expectation', return_value={'source': SOURCE}):
            self.assertEqual(support.prepare(SOURCE, IMAGE, verified, recovery, {}, promoted)['support_attempt'], 2)


if __name__ == '__main__':
    unittest.main()
