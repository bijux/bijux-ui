"""Keep provenance verification distinct from structural fixture controls."""
import copy
import json
import subprocess
import unittest
from unittest.mock import patch

from v1.tooling.distribution import attestation, contracts

DIGEST = 'sha256:' + 'a' * 64
DOCUMENT = {'spdxVersion': 'SPDX-2.3', 'SPDXID': 'SPDXRef-DOCUMENT', 'name': 'controlled inventory',
            'documentNamespace': 'https://example.invalid/sbom', 'packages': [{'name': 'controlled-package'}]}


def verified(kind):
    return [{'verificationResult': {'signature': {'certificate': {
        'runInvocationURI': 'https://github.com/bijux/bijux-ui/actions/runs/42/attempts/2'}},
        'statement': {'predicateType': kind, 'subject': [{'name': contracts.IMAGE, 'digest': {'sha256': 'a' * 64}}],
                      'predicate': copy.deepcopy(DOCUMENT) if kind == attestation.SPDX else {'buildDefinition': {}}}}}]


class DistributionAttestationTests(unittest.TestCase):
    def test_exact_structural_subject_and_attempt_are_required(self):
        for kind in [attestation.PROVENANCE, attestation.SPDX]:
            value = verified(kind)
            self.assertEqual(attestation.statement(value, DIGEST, kind, 42, 2), value[0]['verificationResult']['statement'])
            for change in ['digest', 'run', 'attempt', 'subject', 'predicate', 'duplicate', 'missing']:
                changed = copy.deepcopy(value)
                arguments = [changed, DIGEST, kind, 42, 2]
                if change == 'digest': arguments[1] = 'sha256:' + 'b' * 64
                elif change == 'run': arguments[3] = 43
                elif change == 'attempt': arguments[4] = True
                elif change == 'subject': changed[0]['verificationResult']['statement']['subject'][0]['name'] = 'another/image'
                elif change == 'predicate': changed[0]['verificationResult']['statement']['predicateType'] = 'another/type'
                elif change == 'duplicate': changed.append(copy.deepcopy(changed[0]))
                else: changed[0]['verificationResult'].pop('signature')
                with self.subTest(kind=kind, change=change), self.assertRaises(ValueError): attestation.statement(*arguments)

    def test_empty_or_different_sbom_cannot_establish_the_expected_document(self):
        with self.assertRaises(ValueError): attestation.sbom({**DOCUMENT, 'packages': []})
        with self.assertRaises(ValueError):
            attestation.statement(verified(attestation.SPDX), DIGEST, attestation.SPDX, 42, 2, {**DOCUMENT, 'name': 'other'})

    def test_sbom_must_represent_the_independently_observed_installed_packages(self):
        document = copy.deepcopy(DOCUMENT)
        document['packages'] = [{'name': 'controlled-package', 'externalRefs': [
            {'referenceType': 'purl', 'referenceLocator': 'pkg:pypi/controlled-package@1.2.3'}]},
            {'name': 'vendored-package', 'externalRefs': [
            {'referenceType': 'purl', 'referenceLocator': 'pkg:pypi/vendored-package@0.1.0'}]}]
        self.assertEqual(attestation.native_packages(document, {'controlled-package': '1.2.3'})['pypi_inventory_entries'], 2)
        for expected in [{'controlled-package': '2.0.0'}, {'missing-package': '1.0.0'}, {}]:
            with self.assertRaises(ValueError): attestation.native_packages(document, expected)
        git = {'record': contracts.GIT_PACKAGE}
        with self.assertRaises(ValueError): attestation.native_packages(document, {'controlled-package': '1.2.3'}, git)
        document['packages'].append({'name': 'git', 'versionInfo': contracts.GIT_PACKAGE['version'], 'externalRefs': [
            {'referenceType': 'purl', 'referenceLocator': 'pkg:deb/debian/git@1%3A2.47.3-0%2Bdeb13u1?arch=amd64&distro=debian-13.8'}]})
        result = attestation.native_packages(document, {'controlled-package': '1.2.3'}, git)
        self.assertEqual(result['git_package'], {'version': contracts.GIT_PACKAGE['version'], 'architecture': 'amd64'})
        document['packages'][-1]['externalRefs'][0]['referenceLocator'] = 'pkg:deb/debian/git@1%3A2.47.3-0%2Bdeb13u1?arch=arm64'
        with self.assertRaises(ValueError): attestation.native_packages(document, {'controlled-package': '1.2.3'}, git)

    def test_native_verifier_receives_closed_role_source_and_runner_policy_before_acceptance(self):
        calls = []
        def execute(arguments, **kwargs):
            calls.append(arguments)
            self.assertEqual(kwargs['env']['GH_HOST'], 'github.com')
            return subprocess.CompletedProcess(arguments, 0, json.dumps(verified(arguments[-1])).encode(), b'')
        with patch.object(attestation.subprocess, 'run', side_effect=execute):
            result = attestation.verify(contracts.IMAGE + '@' + DIGEST, 'c' * 40, 42, 2, DOCUMENT)
        self.assertEqual(len(calls), 2)
        self.assertEqual(result['sbom'], DOCUMENT)
        for arguments in calls:
            self.assertIn('--deny-self-hosted-runners', arguments)
            self.assertEqual(arguments[arguments.index('--signer-workflow') + 1], 'bijux/bijux-ui/.github/workflows/mkdocs-candidate.yml')
            self.assertEqual(arguments[arguments.index('--source-digest') + 1], 'c' * 40)
            self.assertEqual(arguments[arguments.index('--source-ref') + 1], 'refs/heads/main')
        with patch.object(attestation.subprocess, 'run', return_value=subprocess.CompletedProcess([], 1, b'', b'unavailable')):
            with self.assertRaises(ValueError): attestation.verify(contracts.IMAGE + '@' + DIGEST, 'c' * 40, 42, 2)
