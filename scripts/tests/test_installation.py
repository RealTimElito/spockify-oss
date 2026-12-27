import importlib.util
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

ROOT=Path(__file__).resolve().parents[2]
spec=importlib.util.spec_from_file_location('env_config',ROOT/'docker/env_config.py')
env_config=importlib.util.module_from_spec(spec);spec.loader.exec_module(env_config)

class InstallationTests(unittest.TestCase):
    def test_example_is_literal_data_not_shell_commands(self):
        values=env_config.read_env(ROOT/'.env.example')
        self.assertEqual(values['OLLAMA_PULL_MODELS'],'llama3.2:3b llama3.1:8b codestral')

    def test_dotenv_rejects_execution_without_echoing_secret(self):
        with tempfile.TemporaryDirectory() as temp:
            path=Path(temp)/'.env'; marker=Path(temp)/'executed'
            path.write_text('SECRET=$(touch '+str(marker)+')\n')
            result=subprocess.run(['python3',str(ROOT/'docker/env_config.py'),str(path)],capture_output=True,text=True)
            self.assertNotEqual(result.returncode,0);self.assertFalse(marker.exists())
            self.assertNotIn(str(marker),result.stderr)

    def fixture(self,temp):
        root=Path(temp); (root/'docker').mkdir(); (root/'bin').mkdir()
        for name in ['run.sh','clean.sh','engine.sh','env_config.py']:
            shutil.copyfile(ROOT/'docker'/name,root/'docker'/name)
        for name in ['docker-compose.yml','docker-compose.podman.yml','.env.example']:
            shutil.copyfile(ROOT/name,root/name)
        log=root/'calls'
        # Runtime fixtures never contact a real daemon.
        stub='#!/bin/bash\nprintf "%s\\n" "$*" >> "$TEST_CALLS"\nif [[ "$*" == *--help* ]]; then echo --remove-orphans; fi\nexit 0\n'
        for name in ['docker','podman','podman-compose','curl']:
            (root/'bin'/name).write_text(stub);(root/'bin'/name).chmod(0o755)
        environ=dict(os.environ,PATH=str(root/'bin')+':'+os.environ['PATH'],TEST_CALLS=str(log),SPOCKIFY_CONTAINER_ENGINE='docker')
        return root,log,environ

    def test_clean_first_and_repeated_start_preserve_data(self):
        with tempfile.TemporaryDirectory() as temp:
            root,log,environ=self.fixture(temp)
            for _ in range(2):
                result=subprocess.run(['bash','docker/run.sh'],cwd=root,env=environ,capture_output=True,text=True,timeout=10)
                self.assertEqual(result.returncode,0,result.stderr)
            self.assertTrue((root/'.env').is_file())
            marker=root/'data/spockify/ollama/keep';marker.write_text('model-fixture')
            result=subprocess.run(['bash','docker/clean.sh'],cwd=root,env=environ,capture_output=True,text=True,timeout=10)
            self.assertEqual(result.returncode,0,result.stderr);self.assertTrue(marker.exists())
            self.assertNotIn('rm -f',log.read_text());self.assertNotIn('name=^spockify',log.read_text())

    def test_env_engine_is_applied_before_selection(self):
        with tempfile.TemporaryDirectory() as temp:
            root,log,environ=self.fixture(temp);environ.pop('SPOCKIFY_CONTAINER_ENGINE')
            (root/'.env').write_text('SPOCKIFY_CONTAINER_ENGINE=docker\n')
            result=subprocess.run(['bash','docker/run.sh','status'],cwd=root,env=environ,capture_output=True,text=True,timeout=10)
            self.assertEqual(result.returncode,0,result.stderr)
            self.assertIn('compose -f docker-compose.yml ps',log.read_text())

    def test_custom_storage_refused_before_destructive_compose(self):
        with tempfile.TemporaryDirectory() as temp:
            root,log,environ=self.fixture(temp)
            (root/'.env').write_text('STORAGE_ROOT=/\n')
            result=subprocess.run(['bash','docker/clean.sh','--data'],cwd=root,env=environ,capture_output=True,text=True,timeout=10)
            self.assertNotEqual(result.returncode,0);self.assertNotIn('down',log.read_text())
            self.assertIn('Refusing automatic deletion',result.stderr)

    def test_status_does_not_create_environment_or_data(self):
        with tempfile.TemporaryDirectory() as temp:
            root,log,environ=self.fixture(temp)
            result=subprocess.run(['bash','docker/run.sh','status'],cwd=root,env=environ,capture_output=True,text=True,timeout=10)
            self.assertEqual(result.returncode,0,result.stderr)
            self.assertFalse((root/'.env').exists());self.assertFalse((root/'data').exists())

    def test_image_config_id_is_not_presented_as_registry_digest(self):
        with tempfile.TemporaryDirectory() as temp:
            root,log,environ=self.fixture(temp)
            shutil.copyfile(ROOT/'docker/record-image-digests.sh',root/'docker/record-image-digests.sh')
            (root/'bin/docker').write_text('#!/bin/bash\nif [[ "$*" == *".Id"* ]]; then echo sha256:'+'a'*64+'; fi\nexit 0\n')
            result=subprocess.run(['bash','docker/record-image-digests.sh'],cwd=root,env=dict(environ,TMPDIR=temp),capture_output=True,text=True,timeout=10)
            self.assertEqual(result.returncode,1,result.stderr)
            self.assertNotIn('@sha256:',result.stdout)
            self.assertIn('no verified local RepoDigest',result.stdout)

    def test_explicit_empty_models_skips_every_runtime_call(self):
        result=subprocess.run(['sh',str(ROOT/'docker/ollama-pull.sh')],env=dict(os.environ,OLLAMA_PULL_MODELS=''),capture_output=True,text=True,timeout=5)
        self.assertEqual(result.returncode,0,result.stderr)
        self.assertIn('skipping pulls',result.stdout)

    def test_gpu_status_does_not_probe_devices_or_create_containers(self):
        with tempfile.TemporaryDirectory() as temp:
            root,log,environ=self.fixture(temp);environ['SPOCKIFY_CONTAINER_ENGINE']='podman'
            result=subprocess.run(['bash','docker/run.sh','--gpu','status'],cwd=root,env=environ,capture_output=True,text=True,timeout=10)
            self.assertEqual(result.returncode,0,result.stderr)
            self.assertFalse(any('run ' in line or 'pull ' in line for line in log.read_text().splitlines()))

    def test_podman_gpu_excludes_docker_gpu_overlay(self):
        with tempfile.TemporaryDirectory() as temp:
            root,log,environ=self.fixture(temp)
            for name in ['docker-compose.gpu.yml','docker-compose.gpu.podman.yml']:
                shutil.copyfile(ROOT/name,root/name)
            prefix=(ROOT/'docker/run.sh').read_text().split('CMD="up"')[0]
            # Invoke actual overlay assembly with simulated hardware only.
            script=prefix+'''\nENGINE=(podman-compose); GPU=1; DEMO_PROFILE="";
append_podman_gpu_overlay() { FILES+=(-f docker-compose.gpu.podman.yml); }
init_compose_files
printf '%s\\n' "${FILES[@]}"
'''
            path=root/'docker/probe.sh';path.write_text(script)
            result=subprocess.run(['bash',str(path)],cwd=root,env=environ,capture_output=True,text=True,timeout=10)
            self.assertEqual(result.returncode,0,result.stderr)
            self.assertNotIn('docker-compose.gpu.yml',result.stdout)
            self.assertIn('docker-compose.gpu.podman.yml',result.stdout)

if __name__=='__main__':unittest.main()
