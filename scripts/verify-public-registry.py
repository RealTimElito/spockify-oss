#!/usr/bin/env python3
"""Download a registry artifact and verify its payload against the reviewed VSIX."""
import argparse
import gzip
import hashlib
import io
import json
from pathlib import Path
import re
import sys
import socket
import time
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
        # the wire response; registry payloads are compared after decoding.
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


def wait_for(operation, seconds, deadline=None):
    """Retry visibility/temporary transport errors within one shared deadline."""
    if deadline is None: deadline = time.monotonic() + seconds
    first = True
    while True:
        remaining = deadline - time.monotonic()
        if (seconds and remaining <= 0) or (not seconds and not first):
            raise TimeoutError('Registry visibility verification timed out; preserve the upload and resume in verify-only mode')
        first = False
        try:
            result = operation(min(30, remaining) if seconds else 30)
            if seconds and time.monotonic() > deadline:
                raise TimeoutError('Registry verification exceeded its deadline')
            return result
        except urllib.error.HTTPError as error:
            if error.code not in {404, 429, 502, 503, 504}: raise
        except urllib.error.URLError as error:
            if not isinstance(error.reason, (TimeoutError, ConnectionError, socket.gaierror)): raise
        except TimeoutError:
            pass
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise TimeoutError('Registry visibility verification timed out; preserve the upload and resume in verify-only mode')
        print('Registry is not yet visible; waiting without uploading again.', file=sys.stderr)
        time.sleep(min(5, remaining))


def listing_visible(channel, version, timeout):
    if channel == 'open-vsx':
        request = 'https://open-vsx.org/api/spockify/spockify'
    else:
        request = urllib.request.Request(
            'https://marketplace.visualstudio.com/_apis/public/gallery/extensionquery',
            data=json.dumps({'filters': [{'criteria': [{'filterType': 7, 'value': 'GiggleByteAB.spockify'}]}], 'flags': 403}).encode(),
            headers={'Content-Type': 'application/json', 'Accept': 'application/json;api-version=7.2-preview.1'})
    with urllib.request.urlopen(request, timeout=timeout) as response:
        data = response.read(4 * 1024 * 1024 + 1)
        if len(data) > 4 * 1024 * 1024: raise ValueError('Oversized registry listing')
        listing = json.loads(data)
    if channel == 'open-vsx':
        if (listing.get('namespace'), listing.get('name')) != ('spockify', 'spockify'):
            raise ValueError('Unexpected Open VSX listing identity')
        visible = listing.get('version') == version or version in listing.get('allVersions', {})
    else:
        extensions = listing['results'][0]['extensions']
        if not extensions:
            visible = False
        else:
            extension = extensions[0]
            if (extension['publisher']['publisherName'], extension['extensionName']) != ('GiggleByteAB', 'spockify'):
                raise ValueError('Unexpected Marketplace listing identity')
            visible = any(item['version'] == version for item in extension['versions'])
    if not visible:
        raise urllib.error.HTTPError(str(request), 404, 'Version not yet listed', {}, None)
    return True


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--channel', choices=['vscode-marketplace', 'open-vsx'], required=True)
    p.add_argument('--version', required=True)
    p.add_argument('--artifacts', type=Path, required=True)
    p.add_argument('--probe', action='store_true')
    p.add_argument('--wait-seconds', type=int, default=0, help='Bounded post-publication visibility wait (0–600)')
    p.add_argument('--check-listing', action='store_true')
    args = p.parse_args()
    if not 0 <= args.wait_seconds <= 600: p.error('--wait-seconds must be between 0 and 600')
    if args.probe and (args.wait_seconds or args.check_listing): p.error('--probe cannot wait or check listing freshness')
    if not re.fullmatch(r'\d+\.\d+\.\d+', args.version): raise ValueError('Invalid version')
    publisher = 'spockify' if args.channel == 'open-vsx' else 'GiggleByteAB'
    if args.channel == 'open-vsx':
        url = f'https://open-vsx.org/api/spockify/spockify/{args.version}/file/spockify.spockify-{args.version}.vsix'
    else:
        url = f'https://marketplace.visualstudio.com/_apis/public/gallery/publishers/GiggleByteAB/vsextensions/spockify/{args.version}/vspackage'
    expected = args.artifacts / f'{publisher}.spockify-{args.version}.vsix'
    expected_data = expected.read_bytes()
    def download(timeout):
        with urllib.request.urlopen(url, timeout=timeout) as response:
            data = read_package(response)
        verify(expected_data, data)
        manifest = json.loads(contents(data)['extension/package.json'])
        if (manifest.get('publisher'), manifest.get('name'), manifest.get('version')) != (publisher, 'spockify', args.version):
            raise ValueError('Unexpected package identity')
        return data
    deadline = time.monotonic() + args.wait_seconds
    if args.probe:
        try: data = download(30)
        except urllib.error.HTTPError as error:
            if error.code == 404:
                print('published=false'); return
            raise
    else:
        data = wait_for(download, args.wait_seconds, deadline)
    if args.check_listing:
        wait_for(lambda timeout: listing_visible(args.channel, args.version, timeout), args.wait_seconds, deadline)
    if args.probe: print('published=true')
    else:
        result = {'channel': args.channel, 'version': args.version, 'url': url,
                  'download_sha256': hashlib.sha256(data).hexdigest(),
                  'reviewed_sha256': hashlib.sha256(expected.read_bytes()).hexdigest(),
                  'payload_verified': True, 'listing_verified': args.check_listing}
        print(json.dumps(result, indent=2))


if __name__ == '__main__': main()
