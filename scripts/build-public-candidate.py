#!/usr/bin/env python3
"""Build review candidates from committed public inputs; never publish or approve."""
import argparse
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import tarfile
import zipfile

from release_inputs import stage_source, verify_source, inspect_archive

PACKAGES = ['spockify-ide-client', 'spockify-mcp', 'spockify-codebase',
            'spockify-shadow-workspace', 'spockify-harness', 'spockify-harness-host', 'spockify-cli']


def run(*args, cwd=None):
    subprocess.run(args, cwd=cwd, check=True)


def copy_tree(source, target):
    shutil.copytree(source, target, ignore=shutil.ignore_patterns('*.map', '*.ts', '*.tsbuildinfo'))


def bundle(source, target, components):
    """Follow production dependencies only, preserving each dependency's resolution."""
    source = source.resolve()
    manifest = json.loads((source / 'package.json').read_text())
    target.mkdir(parents=True)
    local = manifest['name'].startswith('@spockify/')
    if local:
        copy_tree(source / 'dist', target / 'dist')
        for name in ('NOTICE', 'LICENSE', 'README.md', 'catalog', 'schema', 'skills', 'skills-library'):
            path = source / name
            if path.is_file(): shutil.copy2(path, target / name)
            elif path.is_dir(): copy_tree(path, target / name)
    else:
        # Registry packages retain their licensing and runtime support files.
        for path in source.iterdir():
            if path.name in ('node_modules', '.bin'): continue
            if path.is_symlink(): raise ValueError(f'Unexpected runtime link: {path.name}')
            if path.is_dir(): shutil.copytree(path, target / path.name)
            else: shutil.copy2(path, target / path.name)
    deps = dict(manifest.get('dependencies', {}))
    # The existing desktop packager omits the optional native index. The flat
    # index fallback is tested and avoids making a universal VSIX host-specific.
    if manifest['name'] == '@spockify/codebase': deps.pop('@lancedb/lancedb', None)
    for name in deps:
        candidates = [parent / 'node_modules' / name for parent in (source, *source.parents)]
        resolved = next((p for p in candidates if (p / 'package.json').is_file()), None)
        if resolved is None: raise ValueError(f'Missing runtime dependency: {name}')
        bundle(resolved, target / 'node_modules' / name, components)
    manifest.pop('devDependencies', None)
    manifest.pop('scripts', None)
    manifest['dependencies'] = {name: '*' for name in deps}
    (target / 'package.json').write_text(json.dumps(manifest, indent=2)+'\n')
    ref = f"pkg:npm/{manifest['name']}@{manifest['version']}"
    component = {'type': 'library', 'bom-ref': ref, 'name': manifest['name'], 'version': manifest['version']}
    if isinstance(manifest.get('license'), str):
        component['licenses'] = [{'license': {'name': manifest['license']}}]
    components[ref] = component



def bundled_assets(source, components):
    """Record embedded assets that are not represented by npm manifests."""
    katex = source / 'extensions/spockify/media/chat/katex'
    components['bundled:katex'] = {
        'type': 'library', 'bom-ref': 'bundled:katex', 'name': 'KaTeX', 'version': '0.16.22',
        'licenses': [{'license': {'id': 'MIT'}}],
        'properties': [{'name': 'spockify:notice:path', 'value': 'extension/media/chat/katex/LICENSE'},
                       {'name': 'spockify:notice:sha256', 'value': hashlib.sha256((katex/'LICENSE').read_bytes()).hexdigest()}]}
    for notice in sorted((source/'packages/spockify-cli/skills-library/pentest-eval').glob('*/LICENSE')):
        name = notice.parent.name
        ref = 'bundled:pentest-skill:' + name
        components[ref] = {
            'type': 'data', 'bom-ref': ref, 'name': name,
            'licenses': [{'license': {'id': 'Apache-2.0'}}],
            'properties': [{'name': 'spockify:notice:path', 'value': 'spockify/skills-library/pentest-eval/'+name+'/LICENSE'},
                           {'name': 'spockify:notice:sha256', 'value': hashlib.sha256(notice.read_bytes()).hexdigest()}]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[1]
    subprocess.run(['git','diff','--exit-code','HEAD','--','scripts','extensions','packages'],cwd=root,check=True,stdout=subprocess.DEVNULL)
    if args.output.exists(): raise ValueError('Use a new candidate output directory')
    args.output.mkdir(parents=True)
    out = args.output.resolve()
    stage_source(root, 'extension-cli', out / 'inputs')
    source = out / 'inputs/source'
    for package in PACKAGES:
        cwd = source / 'packages' / package
        run('npm', 'ci', '--ignore-scripts', '--no-audit', '--no-fund', cwd=cwd)
        run('npm', 'run', 'build', cwd=cwd)
    ext = source / 'extensions/spockify'
    run('npm', 'ci', '--ignore-scripts', '--no-audit', '--no-fund', cwd=ext)
    run('npm', 'run', 'compile', cwd=ext)
    version = json.loads((ext / 'package.json').read_text())['version']
    artifacts = out / 'artifacts'; artifacts.mkdir()
    components = {}
    for publisher in ('spockify', 'GiggleByteAB'):
        dest = out / publisher; dest.mkdir()
        for name in ('dist', 'media', 'themes', 'bundled-skills'):
            copy_tree(ext / name, dest / name)
        for name in ('README.md', 'CHANGELOG.md', 'LICENSE', 'contributes.chat.json'):
            if (ext / name).exists(): shutil.copy2(ext / name, dest / name)
        manifest = json.loads((ext / 'package.json').read_text())
        for dep, value in manifest['dependencies'].items():
            bundle(ext / value[5:], dest / 'node_modules' / dep, components)
        manifest['publisher'] = publisher
        manifest.pop('devDependencies', None); manifest.pop('scripts', None)
        manifest['dependencies'] = {name: '*' for name in manifest['dependencies']}
        manifest['files'] = ['dist/**', 'media/**', 'themes/**', 'bundled-skills/**', 'node_modules/**',
                             'README.md', 'CHANGELOG.md', 'LICENSE', 'contributes.chat.json']
        (dest / 'package.json').write_text(json.dumps(manifest, indent=2)+'\n')
        run(str(root / 'scripts/release-tools/node_modules/.bin/vsce'), 'package', '--dependencies',
            '--out', str(artifacts / f'{publisher}.spockify-{version}.vsix'), cwd=dest)
    cli = out / 'cli/spockify'
    bundle(source / 'packages/spockify-cli', cli, components)
    with tarfile.open(artifacts / f'spockify-cli-{version}.tar.gz', 'w:gz') as archive:
        archive.add(cli, arcname='spockify')
    bundled_assets(source, components)
    sbom = {'bomFormat': 'CycloneDX', 'specVersion': '1.6', 'version': 1,
            'components': sorted(components.values(), key=lambda c: c['bom-ref'])}
    (artifacts / 'sbom.cdx.json').write_text(json.dumps(sbom, indent=2)+'\n')
    receipt = json.loads((out / 'inputs/.release-inputs.json').read_text())
    # Compilation intentionally creates ignored files. Re-stage committed inputs
    # separately to verify that the source identity has not moved.
    stage_source(root, 'extension-cli', out / 'verification')
    verify_source(root, out / 'verification')
    assert receipt == json.loads((out / 'verification/.release-inputs.json').read_text())
    records = []
    for path in sorted(artifacts.iterdir()):
        inspect_archive(path)
        records.append({'name': path.name, 'sha256': hashlib.sha256(path.read_bytes()).hexdigest()})
    manifest = {'version': 1, 'release_version': version, 'source_commit': receipt['revision'],
                'inputs_sha256': hashlib.sha256((out / 'inputs/.release-inputs.json').read_bytes()).hexdigest(),
                'publication_approved': False, 'artifacts': records,
                'limitations': ['Native LanceDB omitted; portable flat index fallback is used.',
                                'CLI internal package version remains 0.1.0; distribution version is '+version,
                                'Desktop installers and native editor acceptance are separately required.']}
    (artifacts / 'release-manifest.json').write_text(json.dumps(manifest, indent=2)+'\n')
    (artifacts / 'SHA256SUMS').write_text(''.join(f"{hashlib.sha256(p.read_bytes()).hexdigest()}  {p.name}\n"
        for p in sorted(artifacts.iterdir()) if p.name != 'SHA256SUMS'))
    print(f'Review candidates: {artifacts}. No publication approval granted.')


if __name__ == '__main__': main()
