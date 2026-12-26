#!/usr/bin/env python3
"""Resume a qualified GitHub release without replacing any published byte."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess
import tempfile

REPO = 'RealTimElito/spockify-oss'


def gh(*args):
    return subprocess.check_output(['gh', *args], text=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--version', required=True)
    parser.add_argument('--source', required=True)
    parser.add_argument('--artifacts', type=Path, required=True)
    args = parser.parse_args()
    if not re.fullmatch(r'\d+\.\d+\.\d+', args.version): raise ValueError('Invalid version')
    if not re.fullmatch(r'[a-f0-9]{40}', args.source): raise ValueError('Invalid source')
    tag = 'ide-' + args.version
    # Compare resolved commit, including annotated tags; never move a tag.
    tags = json.loads(gh('api', f'repos/{REPO}/git/matching-refs/tags/{tag}'))
    exact = [ref for ref in tags if ref['ref'] == 'refs/tags/' + tag]
    if exact:
        if json.loads(gh('api', f'repos/{REPO}/commits/{tag}'))['sha'] != args.source:
            raise ValueError('Existing tag differs from qualified source')
    else:
        gh('api', '--method', 'POST', f'repos/{REPO}/git/refs', '-f', 'ref=refs/tags/'+tag, '-f', 'sha='+args.source)
    # --paginate handles historical releases; a network/API error is not absence.
    releases = json.loads(gh('api', '--paginate', '--slurp', f'repos/{REPO}/releases?per_page=100'))
    release = next((r for page in releases for r in page if r['tag_name'] == tag), None)
    if release is None:
        gh('release', 'create', tag, '-R', REPO, '--verify-tag', '--draft', '--title', 'Spockify '+args.version,
           '--notes-file', 'docs/PUBLIC_RELEASE_NOTES.md')
    current = json.loads(gh('release', 'view', tag, '-R', REPO, '--json', 'assets,isDraft'))
    existing = {a['name']: a for a in current['assets']}
    files = sorted(args.artifacts.iterdir())
    if any(not p.is_file() or p.is_symlink() for p in files): raise ValueError('Invalid artifact')
    if set(existing) - {p.name for p in files}:
        raise ValueError('Existing release contains unexpected assets; preserve and investigate')
    with tempfile.TemporaryDirectory() as temporary:
        download = Path(temporary)
        for path in files:
            if path.name in existing:
                gh('release', 'download', tag, '-R', REPO, '--pattern', path.name, '--dir', str(download))
                if hashlib.sha256((download/path.name).read_bytes()).digest() != hashlib.sha256(path.read_bytes()).digest():
                    raise ValueError('Existing release asset differs: '+path.name)
            else:
                gh('release', 'upload', tag, str(path), '-R', REPO)  # intentionally no --clobber
                gh('release', 'download', tag, '-R', REPO, '--pattern', path.name, '--dir', str(download))
                if (download/path.name).read_bytes() != path.read_bytes(): raise ValueError('Download mismatch')
        if current['isDraft']:
            gh('release', 'edit', tag, '-R', REPO, '--draft=false')
    print(f'https://github.com/{REPO}/releases/tag/{tag}')


if __name__ == '__main__': main()
