"""Verify the reusable publication boundary without publishing a site."""
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[3]
WORKFLOW = ROOT / '.github/workflows/deploy-documentation.yml'


class DocumentationDeploymentTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        data = subprocess.check_output(
            ['ruby', '-rpsych', '-rjson', '-e',
             'puts JSON.generate(Psych.safe_load(File.read(ARGV[0])))', str(WORKFLOW)],
            text=True,
        )
        cls.workflow = json.loads(data)

    def step(self, job, name):
        return next(step for step in self.workflow['jobs'][job]['steps'] if step['name'] == name)

    def test_publication_requires_exact_commit_and_admission(self):
        self.assertEqual(self.workflow['on']['workflow_call']['inputs']['accepted_commit']['required'], True)
        jobs = self.workflow['jobs']
        admission = self.step('publication_admission', 'Authorize authenticated exact-commit publication')
        self.assertEqual(admission['env']['PUBLICATION_COMMIT'], '${{ inputs.accepted_commit }}')
        self.assertEqual(admission['env']['PUBLICATION_RUN_SHA'], '${{ github.sha }}')
        self.assertEqual(admission['run'], 'python3 .bijux/shared/bijux-gh/scripts/publication_admission.py')
        self.assertIn('publication_admission', jobs['build']['needs'])
        self.assertIn('publication_admission', jobs['deploy']['needs'])
        self.assertIn('build', jobs['deploy']['needs'])
        for job in ('build', 'deploy'):
            self.assertIn("needs.publication_admission.result == 'success'", jobs[job]['if'])
            self.assertIn("github.event_name == 'workflow_dispatch'", jobs[job]['if'])
            self.assertIn("github.ref == 'refs/heads/main'", jobs[job]['if'])
        self.assertEqual(jobs['deploy']['permissions'], {'pages': 'write', 'id-token': 'write'})
        self.assertEqual(jobs['deploy']['environment']['name'], 'github-pages')

    def test_event_and_artifact_checks_reject_untrusted_inputs(self):
        root = ROOT / 'artifacts/v1/deployment-workflow-test'
        root.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=root) as directory:
            folder = Path(directory)
            output = folder / 'output'
            event = self.step('build', 'Validate publication event and ref')['run']
            def run(script, **extra):
                return subprocess.run(['bash', '-c', script], cwd=folder,
                    env={**os.environ, 'GITHUB_OUTPUT': str(output), **extra},
                    capture_output=True, text=True, check=False).returncode
            self.assertEqual(run(event, PUBLICATION_EVENT='workflow_dispatch', PUBLICATION_REF='refs/heads/main'), 0)
            self.assertNotEqual(run(event, PUBLICATION_EVENT='pull_request', PUBLICATION_REF='refs/heads/main'), 0)
            self.assertNotEqual(run(event, PUBLICATION_EVENT='workflow_dispatch', PUBLICATION_REF='refs/heads/other'), 0)
            artifact = self.step('build', 'Resolve docs artifact directory')['run']
            site = folder / 'artifacts/docs/site'
            site.mkdir(parents=True)
            (site / 'index.html').write_text('ok')
            self.assertEqual(run(artifact, DOCS_SITE_DIR='artifacts/docs/site'), 0)
            self.assertNotEqual(run(artifact, DOCS_SITE_DIR='artifacts/docs/../site'), 0)
            (folder / 'artifacts/link').symlink_to(site, target_is_directory=True)
            self.assertNotEqual(run(artifact, DOCS_SITE_DIR='artifacts/link'), 0)


if __name__ == '__main__':
    unittest.main()
