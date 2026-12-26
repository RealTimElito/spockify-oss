import contextlib
import io
import importlib.util
import json
from pathlib import Path
import tempfile
import struct
import hashlib
import gzip
import os
import subprocess
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
import sys
sys.path.insert(0, str(ROOT / 'scripts'))
spec = importlib.util.spec_from_file_location('gate', ROOT / 'scripts/verify-public-release.py')
gate = importlib.util.module_from_spec(spec); spec.loader.exec_module(gate)
spec = importlib.util.spec_from_file_location('desktop', ROOT / 'scripts/build-public-desktop.py')
desktop = importlib.util.module_from_spec(spec); spec.loader.exec_module(desktop)
spec = importlib.util.spec_from_file_location('replacement', ROOT / 'apps/spockify-ide/scripts/replace-jschardet.py')
replacement = importlib.util.module_from_spec(spec); spec.loader.exec_module(replacement)
spec = importlib.util.spec_from_file_location('registry', ROOT / 'scripts/verify-public-registry.py')
registry = importlib.util.module_from_spec(spec); spec.loader.exec_module(registry)


class RegistryResponseTests(unittest.TestCase):
    def response(self, data, encoding):
        response = io.BytesIO(data)
        response.headers = {'Content-Encoding': encoding}
        return response

    def test_identity_and_http_gzip_return_identical_package_bytes(self):
        data = b'PK\x03\x04registry VSIX bytes'
        self.assertEqual(registry.read_package(self.response(data, 'identity')), data)
        self.assertEqual(registry.read_package(self.response(gzip.compress(data), 'gzip')), data)

    def test_wire_and_decoded_size_limits_are_enforced(self):
        with patch.object(registry, 'MAX_DOWNLOAD', 64):
            with self.assertRaises(ValueError):
                registry.read_package(self.response(b'x'*65, 'identity'))
            with self.assertRaises(ValueError):
                registry.read_package(self.response(gzip.compress(b'x'*1000), 'gzip'))

    def test_corrupt_and_unsupported_encodings_are_rejected(self):
        with self.assertRaises(OSError): registry.read_package(self.response(b'not gzip', 'gzip'))
        with self.assertRaises(ValueError): registry.read_package(self.response(b'body', 'br'))


class DesktopProductDateTests(unittest.TestCase):
    def test_public_injection_requires_source_date_and_preserves_upstream_identity(self):
        script = (ROOT/'apps/spockify-ide/scripts/inject-bundled-extensions.sh').read_text()
        program = script.split("node --input-type=module <<'EOF'\n", 1)[1].split('\nEOF', 1)[0]
        with tempfile.TemporaryDirectory() as temporary:
            base, output = Path(temporary)/'product.json', Path(temporary)/'output.json'
            base.write_text(json.dumps({'date':'2026-07-17T15:35:09Z', 'commit':'upstream-commit', 'version':'1.129.1'}))
            env = dict(os.environ, SPOCKIFY_INJECT_PRODUCT_JSON=str(base),
                SPOCKIFY_INJECT_OVERLAY=str(ROOT/'apps/spockify-ide/product/product.overlay.json'),
                SPOCKIFY_INJECT_EXT_PKG=str(ROOT/'extensions/spockify/package.json'),
                SPOCKIFY_INJECT_TMP=str(output), SPOCKIFY_PUBLIC_VSIX='qualified.vsix')
            for date in ('', 'invalid'):
                failed = subprocess.run(['node','--input-type=module'],input=program,text=True,
                    capture_output=True,env=dict(env,SPOCKIFY_PUBLIC_BUILD_DATE=date))
                self.assertNotEqual(failed.returncode, 0)
                self.assertIn('valid source commit build date', failed.stderr)
            env['SPOCKIFY_PUBLIC_BUILD_DATE'] = '2026-12-26T12:22:09+00:00'
            subprocess.run(['node','--input-type=module'],input=program,text=True,
                capture_output=True,env=env,check=True)
            product = json.loads(output.read_text())
            self.assertEqual(product['date'], '2026-12-26T12:22:09.000Z')
            self.assertEqual(product['spockifyUpstreamBuildDate'], '2026-07-17T15:35:09Z')
            self.assertEqual(product['commit'], 'upstream-commit')
            self.assertEqual(product['version'], '1.129.1')


class AsarInventoryTests(unittest.TestCase):
    def test_library_replacement_updates_size_and_integrity_preserving_original_and_payload(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            app = root/'original'
            archive = app/'resources/app/node_modules.asar'
            sidecar = Path(str(archive)+'.unpacked')/'jschardet/dist/jschardet.min.js'
            sidecar.parent.mkdir(parents=True)
            sidecar.write_bytes(b'old')
            files = {'jschardet': {'files': {'dist': {'files': {'jschardet.min.js': {
                'size':3, 'unpacked':True, 'integrity': {'algorithm':'SHA256', 'blockSize':4,
                'hash':hashlib.sha256(b'old').hexdigest(), 'blocks':[hashlib.sha256(b'old').hexdigest()]}}}}}},
                'LICENSE': {'size':6, 'offset':'0'}}
            self.fixture(archive, files, b'notice')
            original = archive.read_bytes()
            bundle = root/'modified.js'; bundle.write_bytes(b'larger modified library')
            output = root/'modified'
            replacement.replace(app, bundle, output)
            changed = (output/'resources/app/node_modules.asar').read_bytes()
            _, header_size, _, json_size = struct.unpack('<4I', changed[:16])
            header = json.loads(changed[16:16+json_size])
            entry = header['files']['jschardet']['files']['dist']['files']['jschardet.min.js']
            self.assertEqual(entry['size'], bundle.stat().st_size)
            self.assertEqual(entry['integrity']['hash'], hashlib.sha256(bundle.read_bytes()).hexdigest())
            self.assertEqual(entry['integrity']['blocks'], [hashlib.sha256(bundle.read_bytes()[i:i+4]).hexdigest()
                for i in range(0,bundle.stat().st_size,4)])
            self.assertEqual(header['files']['LICENSE'], files['LICENSE'])
            self.assertEqual(changed[8+header_size:], b'notice')
            self.assertEqual((output/sidecar.relative_to(app)).read_bytes(), bundle.read_bytes())
            self.assertEqual(archive.read_bytes(), original)
            self.assertEqual(sidecar.read_bytes(), b'old')
            with self.assertRaises(ValueError): replacement.replace(app, bundle, output)
            with self.assertRaises(ValueError): replacement.replace(app, bundle, app/'nested')

    def test_restricted_api_cannot_enter_desktop_inventory(self):
        with self.assertRaisesRegex(ValueError, 'Restricted upstream'):
            desktop.add_inventory_entry({}, 'modules.asar!/@vscode/copilot-api/package.json',
                b'{"name":"@vscode/copilot-api","version":"0.4.2"}')

    def fixture(self, path, files, payload=b''):
        header = json.dumps({'files': files}).encode()
        padded = (len(header) + 3) // 4 * 4
        path.write_bytes(struct.pack('<4I', 4, padded + 8, padded + 4, len(header))
                         + header + b'\0' * (padded - len(header)) + payload)

    def test_packed_manifest_and_unpacked_license_are_inventoried(self):
        with tempfile.TemporaryDirectory() as temporary:
            path = Path(temporary)/'modules.asar'
            manifest = b'{"name":"fixture-library","version":"2.3.4","license":"LGPL-2.1+"}'
            notice = b'Preserve this original third-party notice.\n'
            self.fixture(path, {'fixture': {'files': {
                'package.json': {'size':len(manifest),'offset':'0'},
                'LICENSE': {'size':len(notice),'unpacked':True}}}}, manifest)
            sidecar = Path(str(path)+'.unpacked')/'fixture/LICENSE'
            sidecar.parent.mkdir(parents=True); sidecar.write_bytes(notice)
            components = {}
            for name, data in desktop.asar_inventory(path):
                desktop.add_inventory_entry(components, 'modules.asar!/'+name, data)
            package = components['desktop:package:modules.asar!/fixture/package.json']
            self.assertEqual((package['name'], package['version']), ('fixture-library', '2.3.4'))
            self.assertEqual(package['licenses'][0]['license']['name'], 'LGPL-2.1+')
            self.assertEqual(components['desktop:notice:modules.asar!/fixture/LICENSE']['hashes'][0]['content'],
                             hashlib.sha256(notice).hexdigest())

    def test_truncated_entries_and_unsafe_paths_fail_closed(self):
        with tempfile.TemporaryDirectory() as temporary:
            path = Path(temporary)/'modules.asar'
            for files in ({'LICENSE': {'size':4,'offset':'0'}},
                          {'..': {'files': {'LICENSE': {'size':0,'offset':'0'}}}}):
                self.fixture(path, files)
                with self.assertRaises(ValueError): list(desktop.asar_inventory(path))

    def test_missing_unpacked_notice_is_not_silently_omitted(self):
        with tempfile.TemporaryDirectory() as temporary:
            path = Path(temporary)/'modules.asar'
            self.fixture(path, {'LICENSE': {'size':3,'unpacked':True}})
            with self.assertRaises(FileNotFoundError): list(desktop.asar_inventory(path))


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
