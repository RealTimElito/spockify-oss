#!/usr/bin/env python3
"""Build Linux desktop from public Git inputs and pinned upstreams, without publication."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import struct
import subprocess
import urllib.request
from release_inputs import stage_source, verify_source


def run(*args, cwd=None, env=None):
    subprocess.run(args, cwd=cwd, env=env, check=True)


def download(spec, destination):
    with urllib.request.urlopen(spec['url'], timeout=60) as response, destination.open('xb') as output:
        shutil.copyfileobj(response, output)
    if hashlib.sha256(destination.read_bytes()).hexdigest() != spec['sha256']:
        raise ValueError('Pinned upstream digest mismatch: '+destination.name)


def clone(spec, destination):
    run('git', 'clone', '--depth', '1', '--branch', spec['tag'], spec['url'], str(destination))
    actual = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=destination, text=True).strip()
    if actual != spec['commit']: raise ValueError('Upstream tag moved; review a new pin')


def inventory_name(name):
    return name == 'package.json' or name.lower().startswith(
        ('license', 'notice', 'thirdpartynotice', 'copying', 'copyright', 'lgpl'))


def asar_inventory(path):
    """Read package metadata and notices, including ASAR's unpacked sidecars."""
    with path.open('rb') as archive:
        prefix = archive.read(16)
        if len(prefix) != 16: raise ValueError('Truncated ASAR header')
        size_size, header_size, payload_size, json_size = struct.unpack('<4I', prefix)
        if (size_size != 4 or header_size != payload_size + 4
                or not 0 < json_size <= payload_size - 4
                or header_size > 64 * 1024 * 1024):
            raise ValueError('Invalid ASAR header')
        header = json.loads(archive.read(json_size))
        data_start = 8 + header_size
        archive_size = path.stat().st_size
        if data_start > archive_size: raise ValueError('Truncated ASAR data')

        def walk(files, parent=''):
            for name, entry in sorted(files.items()):
                if name in ('', '.', '..') or '/' in name or '\\' in name:
                    raise ValueError('Unsafe ASAR entry')
                relative = parent + name
                if 'files' in entry:
                    yield from walk(entry['files'], relative + '/')
                elif inventory_name(name):
                    if 'link' in entry: raise ValueError('Linked ASAR inventory entry')
                    size = entry['size']
                    if not isinstance(size, int) or not 0 <= size <= 16 * 1024 * 1024:
                        raise ValueError('Oversized ASAR inventory entry')
                    if entry.get('unpacked'):
                        sidecar = Path(str(path) + '.unpacked')
                        target = sidecar / relative
                        if target.is_symlink() or not target.resolve().is_relative_to(sidecar.resolve()):
                            raise ValueError('Unsafe ASAR sidecar')
                        if target.stat().st_size != size: raise ValueError('ASAR sidecar size mismatch')
                        data = target.read_bytes()
                    else:
                        offset = int(entry['offset'])
                        if offset < 0 or data_start + offset + size > archive_size:
                            raise ValueError('Truncated ASAR entry')
                        archive.seek(data_start + offset)
                        data = archive.read(size)
                        if len(data) != size: raise ValueError('Truncated ASAR entry')
                    yield relative, data
        yield from walk(header['files'])


def add_inventory_entry(components, relative, data):
    if relative.rsplit('/', 1)[-1] == 'package.json':
        manifest = json.loads(data)
        if not manifest.get('name'): return
        if manifest['name'] == '@vscode/copilot-api':
            raise ValueError('Restricted upstream API library in public desktop')
        ref = 'desktop:package:' + relative
        component = {'type':'library','bom-ref':ref,'name':manifest['name'],
            'version':str(manifest.get('version','unknown')),
            'properties':[{'name':'spockify:distribution:path','value':relative}]}
        if isinstance(manifest.get('license'), str):
            component['licenses'] = [{'license':{'name':manifest['license']}}]
        components[ref] = component
    else:
        ref = 'desktop:notice:' + relative
        components[ref] = {'type':'file','bom-ref':ref,'name':relative,
            'hashes':[{'alg':'SHA-256','content':hashlib.sha256(data).hexdigest()}]}


def desktop_inventory(source, artifacts, pins):
    package = source/'apps/spockify-ide/vendor/VSCode-linux-x64'
    sbom_path = artifacts/'sbom.cdx.json'
    sbom = json.loads(sbom_path.read_text())
    components = {c['bom-ref']: c for c in sbom['components']}
    for key in ('code_oss', 'remote_ssh'):
        spec = pins[key]
        ref = 'desktop:upstream:'+key
        components[ref] = {'type':'library', 'bom-ref':ref, 'name':key,
            'version':spec.get('commit',spec.get('sha256')),
            'externalReferences':[{'type':'distribution','url':spec['url']}]}
    for spec in json.loads((Path(__file__).parent/'runtime-source-lock.json').read_text()):
        ref='desktop:runtime-source:'+spec['name']
        components[ref]={'type':'library','bom-ref':ref,'name':spec['name'],
            'hashes':[{'alg':'SHA-256','content':spec['sha256']}],
            'externalReferences':[{'type':'distribution','url':spec['url']}]}
    for path in sorted(package.rglob('*')):
        if not path.is_file() or path.is_symlink(): continue
        relative = path.relative_to(package).as_posix()
        if path.suffix == '.asar':
            for member, data in asar_inventory(path):
                add_inventory_entry(components, relative + '!/' + member, data)
        elif inventory_name(path.name):
            add_inventory_entry(components, relative, path.read_bytes())
    sbom['components']=sorted(components.values(),key=lambda c:c['bom-ref'])
    sbom_path.write_text(json.dumps(sbom,indent=2)+'\n')


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--candidate', type=Path, required=True)
    args = p.parse_args()
    root = Path(__file__).resolve().parents[1]
    subprocess.run(['git','diff','--exit-code','HEAD','--','scripts','apps','extensions','packages'],cwd=root,check=True,stdout=subprocess.DEVNULL)
    candidate = args.candidate.resolve()
    artifacts = candidate/'artifacts'
    manifest_path = artifacts/'release-manifest.json'
    manifest = json.loads(manifest_path.read_text())
    head = subprocess.check_output(['git','rev-parse','HEAD'],cwd=root,text=True).strip()
    if manifest['source_commit'] != head: raise ValueError('Candidate source differs from desktop source')
    build_date = subprocess.check_output(['git','show','-s','--format=%cI',head],cwd=root,text=True).strip()
    pins = json.loads((root/'scripts/desktop-upstreams.json').read_text())
    if subprocess.check_output(['node','--version'],text=True).strip() != 'v'+pins['code_oss']['node']:
        raise ValueError('Desktop build requires Node '+pins['code_oss']['node'])
    work=candidate/'desktop'
    stage_source(root,'ide',work)
    verify_source(root,work)
    source=work/'source'
    vendor=source/'apps/spockify-ide/vendor/code-oss';vendor.parent.mkdir(parents=True)
    clone(pins['code_oss'],vendor)
    run('python3', str(source/'apps/spockify-ide/scripts/prepare-public-upstream.py'), str(vendor))
    remote=source/'extensions/spockify-remote-ssh/upstream'
    clone(pins['remote_ssh'],remote)
    tools=source/'apps/spockify-ide/build/tools';tools.mkdir(parents=True)
    appimage=tools/'appimagetool-x86_64.AppImage';runtime=tools/'runtime-x86_64'
    download(pins['appimagetool'],appimage);appimage.chmod(0o755)
    runtime_work=candidate/'runtime-build'
    run('python3',str(root/'scripts/build-public-runtime.py'),'--output',str(runtime_work))
    shutil.copy2(runtime_work/'runtime-x86_64',runtime)
    shutil.copy2(runtime_work/'source-kit.tar.gz',artifacts/f"spockify-runtime-source-{manifest['release_version']}.tar.gz")
    shutil.copytree(runtime_work/'source-kit/notices',tools/'runtime-notices')
    shutil.copy2(runtime_work/'source-kit/README.md',tools/'AppImage-runtime-LICENSE')
    manifest['runtime_build']=json.loads((runtime_work/'runtime-manifest.json').read_text())
    env=dict(os.environ, GIT_CONFIG_COUNT='1', GIT_CONFIG_KEY_0='url.https://github.com/.insteadOf',
             GIT_CONFIG_VALUE_0='ssh://git@github.com/', HUSKY='0', npm_config_ignore_scripts='false',
             SPOCKIFY_PUBLIC_VSIX=str(artifacts/f"spockify.spockify-{manifest['release_version']}.vsix"),
             SPOCKIFY_PUBLIC_BUILD_DATE=build_date,
             SPOCKIFY_APPIMAGETOOL_SHA256=pins['appimagetool']['sha256'],
             SPOCKIFY_APPIMAGE_RUNTIME=str(runtime))
    run('npm','ci','--no-audit','--no-fund',cwd=vendor,env=env)
    run('bash',str(source/'apps/spockify-ide/scripts/prepare-icons.sh'),cwd=source,env=env)
    run('bash',str(source/'apps/spockify-ide/scripts/build-desktop.sh'),'--platform','linux','--arch','x64','--keep-package',cwd=source,env=env)
    version=manifest['release_version']
    for name in (f'Spockify-IDE-{version}-x86_64.AppImage',f'Spockify-IDE_{version}_amd64.deb'):
        path=source/'apps/spockify-ide/build'/name
        if not path.is_file() or path.is_symlink():raise ValueError('Desktop output missing: '+name)
        shutil.copy2(path,artifacts/name)
    desktop_inventory(source, artifacts, pins)
    profiles={'extension-cli':manifest['inputs_sha256'],
              'ide':hashlib.sha256((work/'.release-inputs.json').read_bytes()).hexdigest(),
              'runtime_sources':hashlib.sha256((root/'scripts/runtime-source-lock.json').read_bytes()).hexdigest(),
              'runtime_toolchain':hashlib.sha256((root/'scripts/runtime-toolchain-lock.json').read_bytes()).hexdigest(),
              'upstreams':hashlib.sha256((root/'scripts/desktop-upstreams.json').read_bytes()).hexdigest()}
    manifest['input_profiles']=profiles
    manifest['inputs_sha256']=hashlib.sha256(json.dumps(profiles,sort_keys=True).encode()).hexdigest()
    manifest['desktop_upstreams']=pins
    manifest['limitations']=[x for x in manifest['limitations'] if not x.startswith('Desktop installers')]
    manifest['limitations'].append('Desktop native installation and upgrade acceptance required separately.')
    manifest['artifacts']=[{'name':path.name,'sha256':hashlib.sha256(path.read_bytes()).hexdigest()}
       for path in sorted(artifacts.iterdir()) if path.name not in ('release-manifest.json','SHA256SUMS')]
    manifest_path.write_text(json.dumps(manifest,indent=2)+'\n')
    (artifacts/'SHA256SUMS').write_text(''.join(f'{hashlib.sha256(path.read_bytes()).hexdigest()}  {path.name}\n'
       for path in sorted(artifacts.iterdir()) if path.name!='SHA256SUMS'))
    print('Desktop review candidates added; no installation or publication approval implied.')


if __name__ == '__main__':main()
