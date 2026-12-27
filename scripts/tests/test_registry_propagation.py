import importlib.util
import io
import json
from pathlib import Path
import unittest
import urllib.error
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location('registry', ROOT/'scripts/verify-public-registry.py')
registry = importlib.util.module_from_spec(spec); spec.loader.exec_module(registry)

class PropagationTests(unittest.TestCase):
    def test_waits_for_visibility_without_republishing(self):
        missing = urllib.error.HTTPError('https://registry.invalid', 404, 'pending', {}, None)
        with patch.object(registry.time, 'sleep') as sleep:
            with patch.object(registry.time, 'monotonic', side_effect=[0, 0, 1, 2, 2]):
                calls = iter([missing, b'approved'])
                def operation(timeout):
                    value = next(calls)
                    if isinstance(value, Exception): raise value
                    return value
                self.assertEqual(registry.wait_for(operation, 10), b'approved')
            sleep.assert_called_once()

    def test_auth_integrity_and_invalid_json_fail_immediately(self):
        failures = [urllib.error.HTTPError('https://registry.invalid', c, 'denied', {}, None) for c in [401, 403]]
        failures += [ValueError('payload differs'), json.JSONDecodeError('invalid', '', 0)]
        for failure in failures:
            with self.subTest(failure=failure), patch.object(registry.time, 'sleep') as sleep:
                def operation(timeout): raise failure
                with self.assertRaises(type(failure)): registry.wait_for(operation, 300)
                sleep.assert_not_called()

    def test_deadline_is_terminal(self):
        with patch.object(registry.time, 'monotonic', side_effect=[0, 0, 10]), patch.object(registry.time, 'sleep') as sleep:
            def operation(timeout): raise urllib.error.HTTPError('https://registry.invalid', 404, 'pending', {}, None)
            with self.assertRaisesRegex(TimeoutError, 'verify-only'): registry.wait_for(operation, 5)
            sleep.assert_not_called()

    def test_wrapped_timeout_retries_but_certificate_error_does_not(self):
        import ssl
        clock = [0]
        attempts = [0]
        def operation(timeout):
            attempts[0] += 1
            if attempts[0] == 1: raise urllib.error.URLError(TimeoutError())
            return True
        with patch.object(registry.time, 'monotonic', side_effect=lambda: clock[0]), patch.object(registry.time, 'sleep', side_effect=lambda n: clock.__setitem__(0, clock[0]+n)):
            self.assertTrue(registry.wait_for(operation, 10))
            self.assertEqual(attempts[0], 2)
            def certificate(timeout): raise urllib.error.URLError(ssl.SSLCertVerificationError())
            with self.assertRaises(urllib.error.URLError): registry.wait_for(certificate, 10)

    def test_no_request_after_final_sleep_and_shared_deadline(self):
        clock = [0]; calls = []
        def operation(timeout):
            calls.append(timeout)
            raise urllib.error.HTTPError('https://registry.invalid', 404, 'pending', {}, None)
        with patch.object(registry.time, 'monotonic', side_effect=lambda: clock[0]), patch.object(registry.time, 'sleep', side_effect=lambda n: clock.__setitem__(0, clock[0]+n)):
            with self.assertRaises(TimeoutError): registry.wait_for(operation, 2)
            self.assertEqual(calls, [2])
            with self.assertRaises(TimeoutError): registry.wait_for(operation, 2, deadline=1)
            self.assertEqual(calls, [2])

    def listing(self, value): return io.BytesIO(json.dumps(value).encode())

    def test_marketplace_old_index_waits_and_wrong_identity_fails(self):
        entry = {'publisher': {'publisherName':'GiggleByteAB'}, 'extensionName':'spockify', 'versions':[{'version':'1.0.21'}]}
        def response(): return self.listing({'results':[{'extensions':[entry]}]})
        with patch.object(registry.urllib.request, 'urlopen', side_effect=lambda *a, **k: response()):
            with self.assertRaises(urllib.error.HTTPError): registry.listing_visible('vscode-marketplace','1.1.1',1)
            entry['versions'] = [{'version':'1.2.0'}, {'version':'1.1.1'}]
            self.assertTrue(registry.listing_visible('vscode-marketplace','1.1.1',1))
            entry['publisher']['publisherName'] = 'wrong'
            with self.assertRaises(ValueError): registry.listing_visible('vscode-marketplace','1.1.1',1)

    def test_openvsx_listing_identity_and_version(self):
        entry = {'namespace':'spockify','name':'spockify','version':'1.1.0'}
        with patch.object(registry.urllib.request, 'urlopen', side_effect=lambda *a, **k: self.listing(entry)):
            with self.assertRaises(urllib.error.HTTPError): registry.listing_visible('open-vsx','1.1.1',1)
            entry['version'] = '1.1.1'
            self.assertTrue(registry.listing_visible('open-vsx','1.1.1',1))
            entry['name'] = 'wrong'
            with self.assertRaises(ValueError): registry.listing_visible('open-vsx','1.1.1',1)

    def test_verify_only_workflow_blocks_both_upload_steps(self):
        # Guard the recovery route independently of registry visibility.
        workflow = (ROOT/'.github/workflows/public-release.yml').read_text()
        for channel in ['vscode-marketplace','open-vsx']:
            self.assertIn(f"matrix.channel == '{channel}' && steps.registry.outputs.published == 'false' && inputs.verify_only != true",workflow)
        self.assertIn("'verify_only requires one registry channel'",workflow)
        self.assertIn('--wait-seconds 300 --check-listing',workflow)
        self.assertIn("if: inputs.verify_only != true && (inputs.channel == matrix.channel",workflow)
        self.assertIn("(inputs.verify_only == true && inputs.channel == matrix.channel)",workflow)

if __name__ == '__main__': unittest.main()
