#!/usr/bin/env python3
"""Read-only qualification gate. Does not create reviews or approval records."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess
import time
from release_inputs import stage_artifacts


def api(path):
    return json.loads(subprocess.check_output(['gh', 'api', path], text=True))


def require_ci(repo, sha, timeout=1800, interval=15):
    deadline = time.monotonic() + timeout
    while True:
        runs = api(f'repos/{repo}/actions/workflows/harness-ci.yml/runs?head_sha={sha}&event=push&per_page=100')['workflow_runs']
        if runs and runs[0]['status'] == 'completed':
            if runs[0]['conclusion'] != 'success':
                raise ValueError(f'Exact-commit Harness CI failed: {sha}')
            return
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise ValueError(f'Timed out waiting for exact-commit Harness CI: {sha}')
        time.sleep(min(interval, remaining))


def reviewed(root, source):
    report = json.loads((root / 'docs/releases/independent-review.json').read_text())
    if (report.get('kind') != 'independent-automated-technical-review'
        or report.get('status') != 'approved' or report.get('source_commit') != source
        or not report.get('reviewer') or report.get('reviewer') == report.get('implementer')
        or report.get('unresolved_findings') != []):
        raise ValueError('Missing qualified independent automated technical review')
    # Bind the reviewed publishing machinery and policies separately from the
    # source commit. The report is evidence, never a fabricated GitHub approval.
    required = {'.github/workflows/public-release.yml', 'scripts/verify-public-release.py',
                'scripts/verify-public-registry.py', 'scripts/release-artifacts.json',
                'scripts/release-inputs.json', 'scripts/release-tools/package-lock.json',
                'scripts/release_inputs.py', 'scripts/publication_boundary.py',
                'scripts/publication-allowlist.json', '.github/workflows/harness-ci.yml',
                '.github/workflows/public-release-candidate.yml', 'scripts/build-public-candidate.py',
                'scripts/publish-public-github.py', 'docs/PUBLIC_RELEASE_NOTES.md',
                'scripts/build-public-desktop.py', 'scripts/desktop-upstreams.json',
                'scripts/build-public-runtime.py', 'scripts/runtime-source-lock.json',
                'scripts/runtime-toolchain-lock.json', 'scripts/runtime-kit/provision.py',
                'scripts/runtime-kit/rebuild.sh', 'scripts/runtime-kit/repack.py', 'scripts/runtime-kit/README.md',
                'scripts/editor-acceptance/index.cjs'}
    required.update(str(p.relative_to(root)) for p in (root/'apps/spockify-ide').rglob('*')
                    if p.is_file() and ('scripts' in p.parts or p.name == 'product.overlay.json'))
    hashes = report.get('reviewed_files', {})
    if not required <= set(hashes): raise ValueError('Incomplete release workflow review')
    for name, digest in hashes.items():
        path = Path(name)
        if path.is_absolute() or '..' in path.parts: raise ValueError('Unsafe review path')
        if hashlib.sha256((root / path).read_bytes()).hexdigest() != digest:
            raise ValueError('Publishing files changed after independent review')
    checks = report.get('checks', {})
    for check in ('licensing', 'publication_boundary', 'clean_install', 'upgrade', 'activation',
                  'provider_configuration', 'cancellation', 'settings_preservation', 'desktop_install'):
        if checks.get(check) is not True: raise ValueError(f'Unqualified release check: {check}')
    return report


def qualify(root, artifact_dir, version, run_id, repo):
    if repo != 'RealTimElito/spockify-oss': raise ValueError('Public repository only')
    if not re.fullmatch(r'\d+\.\d+\.\d+', version): raise ValueError('Invalid version')
    run = api(f'repos/{repo}/actions/runs/{run_id}')
    if (run['path'] != '.github/workflows/public-release-candidate.yml' or run['event'] != 'push'
        or run['head_branch'] != 'main' or run['conclusion'] != 'success'):
        raise ValueError('Candidate must come from successful post-merge candidate workflow')
    manifest = json.loads((artifact_dir / 'release-manifest.json').read_text())
    source = manifest['source_commit']
    if manifest['release_version'] != version or source != run['head_sha']:
        raise ValueError('Version/source mismatch')
    head = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=root, text=True).strip()
    subprocess.run(['git', 'merge-base', '--is-ancestor', source, head], cwd=root, check=True)
    review = reviewed(root, source)
    for sha in {source, head}:
        require_ci(repo, sha)
    expected = {f'spockify.spockify-{version}.vsix', f'GiggleByteAB.spockify-{version}.vsix',
                f'spockify-cli-{version}.tar.gz', f'Spockify-IDE-{version}-x86_64.AppImage',
                f'Spockify-IDE_{version}_amd64.deb', f'spockify-runtime-source-{version}.tar.gz', 'sbom.cdx.json', 'release-manifest.json', 'SHA256SUMS'}
    actual = {p.name for p in artifact_dir.iterdir()}
    reviewed_artifacts = review.get('artifacts', {})
    if set(reviewed_artifacts) != expected: raise ValueError('Independent package review incomplete')
    for name, digest in reviewed_artifacts.items():
        if hashlib.sha256((artifact_dir / name).read_bytes()).hexdigest() != digest:
            raise ValueError('Artifact differs from independent package review')
    if actual != expected: raise ValueError('Coordinated release artifact set incomplete or contains extra files')
    # The committed approval ledger remains authoritative for every byte,
    # including manifests and checksums. This gate cannot generate it.
    stage_artifacts(root, sorted(artifact_dir.iterdir()), artifact_dir.parent / 'approved')
    records = json.loads((artifact_dir.parent / 'approved/.release-inputs.json').read_text())['artifacts']
    if any(r['source_commit'] != source or r['inputs_sha256'] != manifest['inputs_sha256'] for r in records):
        raise ValueError('Artifact provenance differs from candidate source')
    sums = {}
    for line in (artifact_dir / 'SHA256SUMS').read_text().splitlines():
        digest, name = line.split('  ', 1)
        if name in sums or name not in expected - {'SHA256SUMS'}: raise ValueError('Invalid checksum entry')
        sums[name] = digest
    if set(sums) != expected - {'SHA256SUMS'}: raise ValueError('Incomplete checksums')
    for name, digest in sums.items():
        if hashlib.sha256((artifact_dir / name).read_bytes()).hexdigest() != digest:
            raise ValueError('Checksum mismatch')
    return source


if __name__ == '__main__':
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--artifacts', type=Path, required=True)
    p.add_argument('--version', required=True)
    p.add_argument('--run-id', type=int, required=True)
    args = p.parse_args()
    print(qualify(Path.cwd(), args.artifacts.resolve(), args.version, args.run_id, 'RealTimElito/spockify-oss'))
