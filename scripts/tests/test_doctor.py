import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location('doctor', ROOT/'scripts/doctor.py')
doctor = importlib.util.module_from_spec(spec); spec.loader.exec_module(doctor)

class DoctorTests(unittest.TestCase):
    def test_missing_dependencies_are_actionable_and_do_not_start_services(self):
        with patch.object(doctor.shutil,'which',return_value=None), patch.object(doctor.subprocess,'run') as run:
            report = doctor.inspect()
            self.assertFalse(report['ready']); run.assert_not_called()
            self.assertTrue(all(c['action'] for c in report['checks'] if c['status']!='ok'))

    def test_gpu_probe_is_read_only_and_does_not_claim_hardware_qualification(self):
        calls = []
        def output(args):
            calls.append(args)
            if args[0]=='nvidia-smi': return '570.124.04\n'
            return 'version 5.0.0'
        with patch.object(doctor.os,'access',return_value=True), patch.object(doctor.shutil,'which',return_value='/fixture/bin'), patch.object(doctor,'output',side_effect=output):
            result = doctor.inspect(gpu=True)
        self.assertTrue(result['ready'])
        self.assertIn(['nvidia-smi','--query-gpu=driver_version','--format=csv,noheader'],calls)
        self.assertFalse(any(c in {'run','exec','start','restart','generate','configure','pull'} for args in calls for c in args))
        self.assertEqual(result['gpu']['container_access'],'untested')
        self.assertIn('does not qualify',result['qualification'])

    def test_forced_runtime_cannot_be_hidden_by_another_working_engine(self):
        with patch.dict(doctor.os.environ, {'SPOCKIFY_CONTAINER_ENGINE':'docker'}), patch.object(doctor, 'command_ok', side_effect=lambda args: args[0]=='podman'), patch.object(doctor,'output',return_value=None):
            self.assertFalse(doctor.inspect()['ready'])

    def test_preferred_broken_podman_is_not_masked_by_healthy_docker(self):
        with patch.dict(doctor.os.environ, {'SPOCKIFY_CONTAINER_ENGINE':''}), patch.object(doctor.shutil,'which',return_value='/fixture/bin'), patch.object(doctor,'command_ok',side_effect=lambda args: args[0]=='docker'), patch.object(doctor,'output',return_value=None):
            self.assertFalse(doctor.inspect()['ready'])

    def test_docker_compatibility_wrapper_cannot_report_docker_ready(self):
        with patch.dict(doctor.os.environ, {'SPOCKIFY_CONTAINER_ENGINE':'docker'}), patch.object(doctor.shutil,'which',return_value='/fixture/bin'), patch.object(doctor,'output',return_value='podman version 5.8.11'):
            self.assertFalse(doctor.inspect()['ready'])

    def test_unresponsive_runtime_is_bounded(self):
        with patch.object(doctor.shutil,'which',return_value='/fixture/bin'), patch.object(doctor.subprocess,'run',side_effect=doctor.subprocess.TimeoutExpired('fixture',8)):
            self.assertFalse(doctor.command_ok(['docker','info']))

    def test_support_report_excludes_secrets_and_raw_inventory(self):
        secret='support-secret-DO-NOT-SHARE'
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp)
            (root/'.env').write_text('LITELLM_MASTER_KEY='+secret+'\nWEBUI_URL=https://internal.example:444\nSPOCKIFY_CHAT_PORT=bad-'+secret+'\n')
            (root/'docker-compose.yml').write_text('services: {}\n')
            raw=json.dumps({'host':{'security':{'rootless':True},'cgroupVersion':'v2','hostname':secret},'password':secret,'address':'192.168.9.9'})
            with patch.object(doctor,'ROOT',root), patch.object(doctor,'output',return_value=raw), patch.object(doctor.shutil,'which',return_value='/private/'+secret), patch.dict(doctor.os.environ,{'AUTHORIZATION':'Bearer '+secret,'PRIVATE_KEY':secret}):
                report=doctor.inspect(gpu=True)
            encoded=json.dumps(report)
            for private in [secret,'internal.example','192.168.9.9',temp,'Bearer','PRIVATE_KEY']:
                self.assertNotIn(private,encoded)
            self.assertFalse(report['ready'])
            self.assertEqual(report['runtime']['rootless'],True)

    def test_dotenv_engine_selection_and_environment_override(self):
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp); (root/'.env').write_text('SPOCKIFY_CONTAINER_ENGINE=podman\n')
            with patch.object(doctor,'ROOT',root), patch.dict(doctor.os.environ,{'SPOCKIFY_CONTAINER_ENGINE':'docker'}), patch.object(doctor,'output',return_value=None):
                self.assertEqual(doctor.inspect()['runtime']['selected'],'docker')

    def test_report_command_writes_private_json(self):
        import stat
        with tempfile.TemporaryDirectory() as temp:
            with patch.object(doctor,'ROOT',Path(temp)), patch.object(doctor,'inspect',return_value={'ready':True}), patch('sys.argv',['doctor','--report']):
                self.assertEqual(doctor.main(),0)
            reports=list((Path(temp)/'.spockify/reports').glob('*.json'))
            self.assertEqual(len(reports),1)
            self.assertEqual(json.loads(reports[0].read_text()),{'ready':True})
            self.assertEqual(stat.S_IMODE(reports[0].stat().st_mode),0o600)

    def test_runtime_probes_receive_effective_context_without_disclosure(self):
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp);(root/'.env').write_text('DOCKER_CONTEXT=private-context\n')
            seen=[]
            def run(args,**kwargs):
                seen.append(kwargs['env'].get('DOCKER_CONTEXT'))
                return type('Result',(),{'returncode':0,'stdout':''})()
            with patch.object(doctor,'ROOT',root), patch.object(doctor.shutil,'which',return_value='/fixture/bin'), patch.object(doctor.subprocess,'run',side_effect=run), patch.dict(doctor.os.environ,{},clear=True):
                result=doctor.inspect()
            self.assertTrue(seen);self.assertEqual(set(seen),{'private-context'})
            self.assertNotIn('private-context',json.dumps(result))

    def test_provider_rejects_embedded_credentials_without_network(self):
        with patch.object(doctor.urllib.request,'build_opener') as opener:
            self.assertEqual(doctor.provider_check('https://user:secret@private.example'),('invalid',0))
            opener.assert_not_called()

if __name__ == '__main__': unittest.main()
