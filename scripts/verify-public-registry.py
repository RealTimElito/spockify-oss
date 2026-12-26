#!/usr/bin/env python3
"""Download a registry artifact and verify its payload against the reviewed VSIX."""
import argparse
import gzip
import hashlib
import io
import json
from pathlib import Path
import re
import urllib.error
import urllib.request
import zipfile

MAX_DOWNLOAD = 256 * 1024 * 1024


def read_package(response):
    data = response.read(MAX_DOWNLOAD + 1)
    if len(data) > MAX_DOWNLOAD: raise ValueError('Registry response exceeds size limit')
    encoding = response.headers.get('Content-Encoding', 'identity').strip().lower()
    if encoding == 'gzip':
        # urllib does not decode HTTP gzip. Bound the decoded body as well as
        # the wire response; registry signatures are checked after decoding.
        with gzip.GzipFile(fileobj=io.BytesIO(data)) as compressed:
            data = compressed.read(MAX_DOWNLOAD + 1)
    elif encoding != 'identity':
        raise ValueError('Unsupported registry content encoding: ' + encoding)
    if len(data) > MAX_DOWNLOAD: raise ValueError('Registry package exceeds size limit')
    return data


def contents(data):
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        names = archive.namelist()
        if len(names) != len(set(names)): raise ValueError('Duplicate ZIP member')
        if sum(m.file_size for m in archive.infolist()) > 1024**3: raise ValueError('Oversized package')
        return {name: archive.read(name) for name in names if not name.endswith('/')}


def verify(expected, downloaded):
    local, remote = contents(expected), contents(downloaded)
    # Registries may add their signature container. Original files must remain
    # byte-identical; no runtime, manifest or README exception is permitted.
    for name, value in local.items():
        if remote.get(name) != value: raise ValueError(f'Published payload differs: {name}')
    extra = set(remote) - set(local)
    if extra - {'extension.signature.p7s', 'extension.signature.manifest'}:
        raise ValueError('Unexpected published package additions')


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--channel', choices=['vscode-marketplace', 'open-vsx'], required=True)
    p.add_argument('--version', required=True)
    p.add_argument('--artifacts', type=Path, required=True)
    p.add_argument('--probe', action='store_true')
    args = p.parse_args()
    if not re.fullmatch(r'\d+\.\d+\.\d+', args.version): raise ValueError('Invalid version')
    publisher = 'spockify' if args.channel == 'open-vsx' else 'GiggleByteAB'
    if args.channel == 'open-vsx':
        url = f'https://open-vsx.org/api/spockify/spockify/{args.version}/file/spockify.spockify-{args.version}.vsix'
    else:
        url = f'https://marketplace.visualstudio.com/_apis/public/gallery/publishers/GiggleByteAB/vsextensions/spockify/{args.version}/vspackage'
    try:
        with urllib.request.urlopen(url, timeout=60) as response:
            data = read_package(response)
    except urllib.error.HTTPError as error:
        if error.code == 404 and args.probe:
            print('published=false'); return
        raise
    expected = args.artifacts / f'{publisher}.spockify-{args.version}.vsix'
    verify(expected.read_bytes(), data)
    if args.probe: print('published=true')
    else:
        result = {'channel': args.channel, 'version': args.version, 'url': url,
                  'download_sha256': hashlib.sha256(data).hexdigest(),
                  'reviewed_sha256': hashlib.sha256(expected.read_bytes()).hexdigest(),
                  'payload_verified': True}
        print(json.dumps(result, indent=2))


if __name__ == '__main__': main()
