#!/usr/bin/env python3
"""Read-only installation diagnostics. Never installs packages or starts containers."""
import argparse
from contextvars import ContextVar
import importlib.util
import json
import os
from pathlib import Path
import platform
import re
import shutil
import socket
import subprocess
import time
import urllib.error
import urllib.parse
import urllib.request

PROBE_ENV = ContextVar("probe_environment", default=None)

ROOT = Path(__file__).resolve().parents[1]
_spec = importlib.util.spec_from_file_location('env_config', (ROOT/'docker/env_config.py' if (ROOT/'docker/env_config.py').is_file() else ROOT/'env_config.py'))
_env = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_env)


def output(args):
    """Transient command output is never included in the report or an exception."""
    if not shutil.which(args[0]):
        return None
    try:
        result = subprocess.run(args, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                timeout=8, check=False, text=True, env=PROBE_ENV.get())
        return result.stdout[:262144] if result.returncode == 0 else None
    except (OSError, UnicodeError, subprocess.TimeoutExpired):
        return None


def command_ok(args):
    return output(args) is not None


def version(args):
    value = output(args) or ''
    if args[0] == 'podman-compose':
        value = next((line for line in value.splitlines() if line.startswith('podman-compose version')), '')
    found = re.search(r'(?:version\s+|\bv|\A)([0-9]{1,4}\.[0-9]{1,4}(?:\.[0-9]{1,4})?)', value)
    return found[1] if found else 'unknown'


def distribution():
    try:
        values = dict(line.split('=', 1) for line in Path('/etc/os-release').read_text().splitlines() if '=' in line)
    except (OSError, ValueError):
        return {'id': 'unknown', 'version': 'unknown'}
    distro = values.get('ID', '').strip('"')
    release = values.get('VERSION_ID', '').strip('"')
    return {'id': distro if distro in {'ubuntu', 'debian', 'fedora', 'rhel', 'centos', 'rocky', 'almalinux', 'arch', 'opensuse-tumbleweed', 'opensuse-leap', 'alpine'} else 'other',
            'version': release if re.fullmatch(r'\d{1,4}(\.\d{1,4}){0,2}', release) else 'unknown'}


def runtime_selection(config):
    wanted = config.get('SPOCKIFY_CONTAINER_ENGINE', '')
    podman = bool(shutil.which('podman')) and (bool(shutil.which('podman-compose')) or
        (not shutil.which('docker-compose') and command_ok(['podman', 'compose', 'version'])))
    selected = wanted or ('podman' if podman else 'docker')
    compose = ['podman-compose'] if selected == 'podman' and shutil.which('podman-compose') else [selected, 'compose']
    return selected, compose


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def provider_check(url):
    """Explicit endpoint only. No credentials, redirects, model IDs or body in output."""
    try:
        parts = urllib.parse.urlsplit(url)
    except ValueError:
        return 'invalid', 0
    if parts.scheme not in {'http', 'https'} or not parts.hostname or parts.username or parts.password or parts.query or parts.fragment:
        return 'invalid', 0
    endpoint = url.rstrip('/')
    if not endpoint.endswith('/v1'):
        endpoint += '/v1'
    try:
        opener = urllib.request.build_opener(NoRedirect())
        with opener.open(endpoint+'/models', timeout=5) as response:
            raw = response.read(1024*1024+1)
            if len(raw) > 1024*1024:
                return 'invalid response', 0
            data = json.loads(raw)
            if not isinstance(data, dict) or not isinstance(data.get('data'), list):
                return 'invalid response', 0
            return 'reachable', len(data['data'])
    except urllib.error.HTTPError as error:
        return ('authentication required' if error.code in {401,403} else 'HTTP failure'), 0
    except (OSError, ValueError):
        return 'unreachable', 0


def inspect(cli=False, gpu=False, provider_url=None):
    try:
        config = _env.read_env(ROOT/'.env')
        config.update(os.environ)
        env_ok = True
    except (OSError, ValueError, UnicodeError):
        config = dict(os.environ)
        env_ok = False
    token = PROBE_ENV.set(config)
    try:
        return _inspect(cli, gpu, provider_url, config, env_ok)
    finally:
        PROBE_ENV.reset(token)


def _inspect(cli, gpu, provider_url, config, env_ok):
    checks = []
    distro = distribution()
    def add(name, ok, hint, warning=False, verify='', why=''):
        checks.append({'check': name, 'status': 'ok' if ok else 'warning' if warning else 'missing',
                       'action': '' if ok else hint, 'verify': verify, 'why': why})
    packages = 'dnf install bash make curl python3 podman podman-compose' if distro['id'] == 'fedora' else 'Install bash, make, curl and python3 with the distribution package manager; use the runtime vendor installation guide.'
    for name in ['bash', 'make', 'node', 'npm'] if cli else ['bash', 'make', 'curl', 'python3']:
        add(name, bool(shutil.which(name)), 'Install '+name+'. '+packages, verify=name+' --version', why='Required by the selected source workflow.')
    add('literal environment configuration', env_ok, 'Use NAME=value entries; quote spaces if desired. Shell commands and interpolation are unsupported. No configuration values were collected.', verify='Review .env locally.', why='Launcher and Compose must receive the same configuration.')
    report = {'schema': 1, 'platform': platform.system() if platform.system() in {'Linux','Darwin','Windows'} else 'other',
              'distribution': distro, 'architecture': platform.machine() if platform.machine() in {'x86_64','aarch64','arm64','AMD64'} else 'other', 'checks': checks,
              'mode': 'cli' if cli else 'compose', 'gpu_requested': gpu,
              'environment_file': 'present' if (ROOT/'.env').is_file() else 'absent'}
    if cli:
        node = version(['node', '--version'])
        report['node_version'] = node
        add('Node.js >=18', node != 'unknown' and int(node.split('.')[0]) >= 18, 'Install Node.js 22 LTS (the release build version).', verify='node --version', why='CLI runtime requirement.')
    else:
        selected, compose = runtime_selection(config)
        valid = selected in {'podman', 'docker'}
        add('container engine selection', valid, 'Set SPOCKIFY_CONTAINER_ENGINE to podman or docker, or leave it unset.', why='Only Docker and Podman launchers are supported.')
        shim = selected == 'docker' and 'podman version' in (output(['docker','--version']) or '').lower()
        available = valid and not shim and command_ok([selected, 'info']) and command_ok(compose+['version'])
        add('selected container runtime and Compose', available,
            'Repair the selected runtime and Compose. A podman-docker shim must use the Podman path, not SPOCKIFY_CONTAINER_ENGINE=docker. Fedora: install podman and podman-compose. For Docker follow its distribution installation guide. SPOCKIFY_CONTAINER_ENGINE=docker selects Docker explicitly. Remote inference through the extension/CLI needs no container runtime.', verify='make doctor; inspect the selected runtime info command locally.', why='An installed client alone does not establish daemon connectivity.')
        report['runtime'] = {'selected': selected if valid else 'invalid', 'version': version([selected, '--version']) if valid else 'unknown',
                             'compose_version': version(compose+['version']) if valid else 'unknown', 'rootless': 'unknown', 'cgroups': 'unknown'}
        if available:
            raw = output([selected, 'info', '--format', '{{json .}}'])
            try:
                info = json.loads(raw or '{}')
                if selected == 'podman':
                    rootless = info['host']['security']['rootless']
                    cg = info['host'].get('cgroupVersion')
                else:
                    rootless = any('rootless' in v for v in info.get('SecurityOptions', []) if isinstance(v,str))
                    cg = info.get('CgroupVersion')
                report['runtime']['rootless'] = rootless if isinstance(rootless,bool) else 'unknown'
                report['runtime']['cgroups'] = str(cg) if str(cg) in {'1','2','v1','v2'} else 'unknown'
            except (ValueError, KeyError, TypeError):
                pass
        add('Compose configuration', (ROOT/'docker-compose.yml').is_file(), 'Use a complete public source checkout.', why='Compose definitions are required.')
        add('local environment file', (ROOT/'.env').is_file(), 'The launcher copies .env.example on first start. Review secrets before network exposure.', warning=True, why='Configuration persists between starts.')
        ports = []
        for key, default in [('SPOCKIFY_CHAT_PORT',3080),('SPOCKIFY_API_PORT',4000),('SPOCKIFY_ROUTER_PORT',4100)]:
            raw = config.get(key, str(default))
            valid_port = bool(re.fullmatch(r'[0-9]{1,5}', raw)) and 1 <= int(raw) <= 65535
            add(key+' valid', valid_port, 'Choose a numeric port between 1 and 65535 in .env.', why='Invalid ports prevent Compose startup.')
            if valid_port:
                port = int(raw)
                try:
                    with socket.create_connection(('127.0.0.1', port), timeout=.2):
                        busy = True
                except OSError:
                    busy = False
                ports.append({'port': port, 'loopback_listener': busy})
                add(key+' available', not busy, 'A listener already exists; it may be this installation. Inspect locally with ss -ltn; do not kill unrelated services. Change the configured port if needed.', warning=True, verify='ss -ltn', why='Port conflicts prevent a new listener.')
        report['ports'] = ports
        storage = Path(config.get('STORAGE_ROOT', './data/spockify')).expanduser()
        if not storage.is_absolute(): storage = ROOT/storage
        parent = storage
        while not parent.exists() and parent != parent.parent: parent = parent.parent
        add('storage parent writable', os.access(parent,os.W_OK|os.X_OK), 'Choose a dedicated writable STORAGE_ROOT; review ownership without recursive chmod/chown of unrelated files.', verify='Inspect the chosen storage directory locally.', why='Models and application data require writable storage.')
        report['existing_data'] = storage.is_dir()
        try:
            free = shutil.disk_usage(parent).free//(1024**3)
            report['free_disk_gib'] = free
            add('disk headroom (30 GiB guidance)', free >= 30, 'Default models need roughly 20 GiB plus images and build cache. Free space or use an existing provider; exact usage varies by image/model version.', warning=True, verify='df -h', why='Interrupted downloads/builds can leave partial data.')
        except OSError:
            add('disk space',False,'Inspect free space on the selected storage filesystem.',warning=True,verify='df -h')
    try:
        memory = int(re.search(r'^MemTotal:\s+(\d+)', Path('/proc/meminfo').read_text(), re.M)[1])//(1024**2)
        report['memory_gib'] = memory
    except (OSError, TypeError, ValueError):
        report['memory_gib'] = 'unknown'
    selinux = (output(['getenforce']) or '').strip()
    report['selinux'] = selinux if selinux in {'Enforcing','Permissive','Disabled'} else 'unknown or unavailable'
    if gpu:
        driver = output(['nvidia-smi','--query-gpu=driver_version','--format=csv,noheader'])
        versions = sorted(set(line.strip() for line in (driver or '').splitlines() if re.fullmatch(r'\d{2,4}\.\d{1,4}(\.\d{1,4})?',line.strip())))
        add('NVIDIA driver responds', bool(versions), 'Install a distribution-supported NVIDIA driver and inspect nvidia-smi locally. CPU-only make up or remote inference remains available.', verify='nvidia-smi', why='GPU containers depend on a working host driver.')
        toolkit = bool(shutil.which('nvidia-ctk'))
        cdi = output(['nvidia-ctk','cdi','list']) if toolkit else None
        report['gpu'] = {'driver_versions': versions, 'toolkit_version': version(['nvidia-ctk','--version']) if toolkit else 'unavailable',
                         'cdi_all_listed': bool(re.search(r'nvidia\.com/gpu=all\b', cdi or '')),
                         'container_access': 'untested', 'cuda_runtime_compatibility': 'untested'}
        add('NVIDIA Container Toolkit', toolkit, 'Follow the NVIDIA Container Toolkit installation guide for the chosen runtime. Do not disable SELinux or use privileged containers as a workaround.', warning=True, verify='nvidia-ctk --version; nvidia-ctk cdi list', why='Device nodes alone do not prove GPU libraries or CDI integration work.')
        add('container GPU and CUDA qualification', False, 'This read-only doctor does not start GPU containers. After an explicitly requested GPU launch, verify the project Ollama container and a real model workload. Driver/CDI discovery is not hardware qualification.', warning=True, verify='make doctor-gpu', why='Container access and model execution need separate evidence.')
    if provider_url:
        state, count = provider_check(provider_url)
        report['provider'] = {'status': state, 'model_count': count}
        add('explicit provider model catalog', state=='reachable' and count>0, 'Check the provider root URL, TLS, authentication and installed model list in the client. This probe sends no API key and follows no redirects. No local GPU is needed for remote inference.', warning=True, why='A listed model is required for first use; a catalog probe does not test inference.')
    report['ready'] = all(c['status'] != 'missing' for c in checks)
    report['qualification'] = 'Prerequisite discovery only; does not qualify Compose startup, model inference, GPU passthrough or Fedora 44. The original Fedora incident awaits reporter evidence.'
    report['privacy'] = 'Allowlisted facts only: no environment values, hostnames, addresses, paths, prompts, model IDs, device UUIDs, raw logs or command output. Inspect this report before sharing.'
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--cli', action='store_true')
    parser.add_argument('--gpu', action='store_true', help='Read-only NVIDIA driver/CDI queries; no inference or container starts')
    parser.add_argument('--provider-url', help='Explicit unauthenticated model catalog probe; URL is omitted from output')
    parser.add_argument('--json', action='store_true')
    parser.add_argument('--report', action='store_true', help='Write a new private-permission JSON report under .spockify/reports; inspect before sharing')
    args = parser.parse_args()
    result = inspect(args.cli, args.gpu, args.provider_url)
    if args.report:
        destination = ROOT/'.spockify/reports'
        destination.mkdir(parents=True, exist_ok=True, mode=0o700)
        path = destination/('doctor-'+time.strftime('%Y%m%dT%H%M%SZ', time.gmtime())+'-'+str(os.getpid())+'.json')
        with open(path, 'x', opener=lambda name, flags: os.open(name,flags,0o600)) as stream:
            json.dump(result,stream,indent=2); stream.write('\n')
        print('Saved '+str(path)+'. Inspect before sharing; no report is uploaded.')
    elif args.json: print(json.dumps(result, indent=2))
    else:
        print(f"{result['distribution']['id']} {result['distribution']['version']} / {result['architecture']}")
        for check in result['checks']:
            print(f"{check['status'].upper()}: {check['check']}" + (f" — {check['action']}" if check['action'] else ''))
            if check['status'] != 'ok' and check['verify']: print('  Verify: '+check['verify'])
        print(result['qualification'])
    return 0 if result['ready'] else 1

if __name__ == '__main__': raise SystemExit(main())
