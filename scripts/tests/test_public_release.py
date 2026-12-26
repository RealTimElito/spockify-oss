import contextlib
import io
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
    def test_ci_waits_for_exact_commit_success(self):
        responses = [{'workflow_runs': []}, {'workflow_runs': [{'status': 'in_progress', 'conclusion': None}]},
                     {'workflow_runs': [{'status': 'completed', 'conclusion': 'success'}]}]
        with patch.object(gate, 'api', side_effect=responses) as api, patch.object(gate.time, 'sleep') as sleep:
            gate.require_ci('owner/repo', 'a'*40)
            self.assertEqual(sleep.call_count, 2)
            self.assertTrue(all('head_sha='+'a'*40 in call.args[0] for call in api.call_args_list))

    def test_ci_failure_is_immediate(self):
        with patch.object(gate, 'api', return_value={'workflow_runs': [{'status': 'completed', 'conclusion': 'failure'}]}), patch.object(gate.time, 'sleep') as sleep:
            with self.assertRaisesRegex(ValueError, 'CI failed'): gate.require_ci('owner/repo', 'sha')
            sleep.assert_not_called()

    def test_ci_missing_run_times_out(self):
        with patch.object(gate, 'api', return_value={'workflow_runs': []}), patch.object(gate.time, 'monotonic', side_effect=[0, 1801]), patch.object(gate.time, 'sleep') as sleep:
            with self.assertRaisesRegex(ValueError, 'Timed out'): gate.require_ci('owner/repo', 'sha')
            sleep.assert_not_called()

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

class GitHubRecoveryTests(unittest.TestCase):
    def setUp(self):
        spec = importlib.util.spec_from_file_location('publish', ROOT/'scripts/publish-public-github.py')
        self.publish = importlib.util.module_from_spec(spec); spec.loader.exec_module(self.publish)

    def run_release(self, directory, responder):
        with patch.object(sys, 'argv', ['publish', '--version', '1.1.0', '--source', 'a'*40,
                                      '--artifacts', str(directory)]), patch.object(self.publish, 'gh', side_effect=responder):
            with contextlib.redirect_stdout(io.StringIO()): self.publish.main()

    def test_partial_release_uploads_only_missing_asset(self):
        with tempfile.TemporaryDirectory() as temporary:
            directory=Path(temporary);(directory/'existing').write_bytes(b'existing');(directory/'missing').write_bytes(b'new')
            calls=[]
            def responder(*args):
                calls.append(args)
                if 'matching-refs' in args[-1]: return json.dumps([{'ref':'refs/tags/ide-1.1.0'}])
                if '/commits/' in args[-1]: return json.dumps({'sha':'a'*40})
                if '--slurp' in args:return json.dumps([[{'tag_name':'ide-1.1.0'}]])
                if args[:2]==('release','view'):return json.dumps({'assets':[{'name':'existing'}],'isDraft':True})
                if args[:2]==('release','download'):
                    name=args[args.index('--pattern')+1];destination=Path(args[args.index('--dir')+1]);(destination/name).write_bytes((directory/name).read_bytes())
                return ''
            self.run_release(directory,responder)
            uploads=[args for args in calls if args[:2]==('release','upload')]
            self.assertEqual(len(uploads),1);self.assertEqual(Path(uploads[0][3]).name,'missing')
            self.assertTrue(any(args[:2]==('release','edit') for args in calls))
            self.assertFalse(any('--clobber' in args for args in calls))

    def test_unexpected_release_asset_is_preserved_and_rejected(self):
        with tempfile.TemporaryDirectory() as temporary:
            directory = Path(temporary); (directory/'expected').write_bytes(b'expected'); calls = []
            def responder(*args):
                calls.append(args)
                if 'matching-refs' in args[-1]: return json.dumps([{'ref':'refs/tags/ide-1.1.0'}])
                if '/commits/' in args[-1]: return json.dumps({'sha':'a'*40})
                if '--slurp' in args: return json.dumps([[{'tag_name':'ide-1.1.0'}]])
                if args[:2] == ('release','view'): return json.dumps({'assets':[{'name':'unexpected'}],'isDraft':True})
                return ''
            with self.assertRaisesRegex(ValueError, 'unexpected assets'): self.run_release(directory, responder)
            self.assertFalse(any(args[:2] in [('release','upload'), ('release','delete-asset'), ('release','edit')] for args in calls))

    def test_existing_asset_mismatch_never_replaces_or_publishes(self):
        with tempfile.TemporaryDirectory() as temporary:
            directory=Path(temporary);(directory/'existing').write_bytes(b'expected');calls=[]
            def responder(*args):
                calls.append(args)
                if 'matching-refs' in args[-1]:return json.dumps([{'ref':'refs/tags/ide-1.1.0'}])
                if '/commits/' in args[-1]:return json.dumps({'sha':'a'*40})
                if '--slurp' in args:return json.dumps([[{'tag_name':'ide-1.1.0'}]])
                if args[:2]==('release','view'):return json.dumps({'assets':[{'name':'existing'}],'isDraft':True})
                if args[:2]==('release','download'):
                    (Path(args[args.index('--dir')+1])/'existing').write_bytes(b'different')
                return ''
            with self.assertRaisesRegex(ValueError,'differs'):self.run_release(directory,responder)
            self.assertFalse(any(args[:2] in [('release','upload'),('release','edit')] for args in calls))

class PinnedDownloadTests(unittest.TestCase):
    def setUp(self):
        import hashlib
        spec = importlib.util.spec_from_file_location('provision', ROOT/'scripts/runtime-kit/provision.py')
        self.provision = importlib.util.module_from_spec(spec); spec.loader.exec_module(self.provision)
        self.input = {'name':'fixture.tar.gz', 'url':'https://example.invalid/fixture',
                      'sha256':hashlib.sha256(b'pinned bytes').hexdigest()}

    def test_transient_failure_retries_identical_input(self):
        from urllib.error import HTTPError
        with tempfile.TemporaryDirectory() as temporary, patch.object(self.provision.urllib.request, 'urlopen',
                side_effect=[HTTPError(self.input['url'],503,'busy',{},None), io.BytesIO(b'pinned bytes')]) as fetch, patch.object(self.provision.time, 'sleep') as sleep:
            with contextlib.redirect_stdout(io.StringIO()):
                result = self.provision.fetch(self.input, Path(temporary))
            self.assertEqual(result.read_bytes(), b'pinned bytes')
            self.assertEqual(fetch.call_count,2); sleep.assert_called_once_with(1)
            self.assertEqual(fetch.call_args_list[0],fetch.call_args_list[1])

    def test_digest_mismatch_is_not_retried_or_cached(self):
        with tempfile.TemporaryDirectory() as temporary, patch.object(self.provision.urllib.request, 'urlopen', return_value=io.BytesIO(b'changed')) as fetch, patch.object(self.provision.time, 'sleep') as sleep:
            with self.assertRaisesRegex(ValueError,'digest mismatch'): self.provision.fetch(self.input,Path(temporary))
            fetch.assert_called_once(); sleep.assert_not_called()
            self.assertFalse((Path(temporary)/self.input['name']).exists())

    def test_permanent_http_error_is_not_retried(self):
        from urllib.error import HTTPError
        with tempfile.TemporaryDirectory() as temporary, patch.object(self.provision.urllib.request, 'urlopen', side_effect=HTTPError(self.input['url'],404,'missing',{},None)) as fetch, patch.object(self.provision.time, 'sleep') as sleep:
            with self.assertRaises(HTTPError): self.provision.fetch(self.input,Path(temporary))
            fetch.assert_called_once(); sleep.assert_not_called()

    def test_retries_are_bounded(self):
        from urllib.error import HTTPError
        with tempfile.TemporaryDirectory() as temporary, patch.object(self.provision.urllib.request, 'urlopen', side_effect=HTTPError(self.input['url'],503,'busy',{},None)) as fetch, patch.object(self.provision.time, 'sleep') as sleep:
            with contextlib.redirect_stdout(io.StringIO()), self.assertRaises(HTTPError): self.provision.fetch(self.input,Path(temporary))
            self.assertEqual(fetch.call_count,4); self.assertEqual(sleep.call_count,3)
