import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
import sys
sys.path.insert(0, str(ROOT / 'scripts'))
spec = importlib.util.spec_from_file_location('gate', ROOT / 'scripts/verify-public-release.py')
gate = importlib.util.module_from_spec(spec); spec.loader.exec_module(gate)


class ReleaseGateTests(unittest.TestCase):
    def test_self_review_and_unresolved_findings_are_rejected(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            report = root / 'docs/releases/independent-review.json'
            report.parent.mkdir(parents=True)
            for reviewer, findings in [('same-agent', []), ('other-agent', ['unresolved'])]:
                report.write_text(json.dumps({'kind': 'independent-automated-technical-review',
                    'status': 'approved', 'source_commit': 'sha', 'implementer': 'same-agent',
                    'reviewer': reviewer, 'unresolved_findings': findings}))
                with self.assertRaisesRegex(ValueError, 'independent'):
                    gate.reviewed(root, 'sha')

    def test_missing_workflow_review_is_rejected(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            report = root / 'docs/releases/independent-review.json'
            report.parent.mkdir(parents=True)
            report.write_text(json.dumps({'kind': 'independent-automated-technical-review',
                'status': 'approved', 'source_commit': 'sha', 'implementer': 'agent-1',
                'reviewer': 'agent-2', 'unresolved_findings': []}))
            with self.assertRaisesRegex(ValueError, 'Incomplete'): gate.reviewed(root, 'sha')

    def test_untrusted_candidate_is_rejected_before_artifacts(self):
        with patch.object(gate, 'api', return_value={'path': '.github/workflows/public-release-candidate.yml',
                    'event': 'pull_request', 'head_branch': 'main', 'conclusion': 'success'}):
            with self.assertRaisesRegex(ValueError, 'post-merge'):
                gate.qualify(ROOT, Path('/nonexistent'), '1.1.0', 123, 'RealTimElito/spockify-oss')

    def test_untrusted_repository_and_version_are_rejected(self):
        for repo, version in [('other/repo', '1.1.0'), ('RealTimElito/spockify-oss', '1; echo bad')]:
            with self.assertRaises(ValueError): gate.qualify(ROOT, ROOT, version, 123, repo)

    def test_gpu_recovery_does_not_change_selinux_policy(self):
        text = (ROOT / 'docker/run.sh').read_text()
        self.assertNotIn('setsebool', text)
        self.assertNotIn('setenforce', text)
        self.assertIn('ausearch -m AVC', text)


if __name__ == '__main__': unittest.main()
