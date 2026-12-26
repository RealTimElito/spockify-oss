#!/usr/bin/env python3
# Copyright Spockify contributors. SPDX-License-Identifier: MIT
"""Create a writable desktop copy with a replacement LGPL jschardet bundle."""
import argparse
import hashlib
import json
from pathlib import Path
import shutil
import struct


def replace(app, bundle, output):
    app, bundle, output = Path(app).resolve(), Path(bundle).resolve(), Path(output).absolute()
    if output.exists() or output.is_symlink() or output.resolve().is_relative_to(app):
        raise ValueError('Output must be a new directory outside the original application')
    archive_relative = Path('resources/app/node_modules.asar')
    library_relative = Path(str(archive_relative) + '.unpacked/jschardet/dist/jschardet.min.js')
    for relative in (archive_relative, library_relative):
        target = app / relative
        if target.is_symlink() or target.resolve() != target or not target.is_file():
            raise ValueError('Expected regular application file: ' + str(relative))
    data = bundle.read_bytes()
    if not data or len(data) > 16 * 1024 * 1024:
        raise ValueError('Replacement must contain between 1 byte and 16 MiB')
    with (app / archive_relative).open('rb') as original:
        prefix = original.read(16)
        if len(prefix) != 16:
            raise ValueError('Truncated ASAR header')
        size_size, header_size, payload_size, json_size = struct.unpack('<4I', prefix)
        if (size_size != 4 or header_size != payload_size + 4
                or not 0 < json_size <= payload_size - 4
                or header_size > 64 * 1024 * 1024
                or 8 + header_size > (app / archive_relative).stat().st_size):
            raise ValueError('Invalid ASAR header')
        header = json.loads(original.read(json_size))
        entry = header
        for component in ('jschardet', 'dist', 'jschardet.min.js'):
            entry = entry['files'][component]
        if entry.get('unpacked') is not True or 'link' in entry or 'files' in entry:
            raise ValueError('Library must be an unpacked regular ASAR entry')
        entry['size'] = len(data)
        if 'integrity' in entry:
            integrity = entry['integrity']
            block_size = integrity.get('blockSize')
            if integrity.get('algorithm') != 'SHA256' or not isinstance(block_size, int) or block_size <= 0:
                raise ValueError('Unsupported ASAR integrity format')
            integrity['hash'] = hashlib.sha256(data).hexdigest()
            integrity['blocks'] = [hashlib.sha256(data[i:i + block_size]).hexdigest()
                                   for i in range(0, len(data), block_size)]
        encoded = json.dumps(header, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
        padded = (len(encoded) + 3) // 4 * 4
        # Preserve the original application. An interrupted output is incomplete;
        # only launch it after this command reports successful completion.
        shutil.copytree(app, output, symlinks=True)
        (output / library_relative).write_bytes(data)
        original.seek(8 + header_size)
        with (output / archive_relative).open('wb') as changed:
            changed.write(struct.pack('<4I', 4, padded + 8, padded + 4, len(encoded)))
            changed.write(encoded)
            changed.write(b'\0' * (padded - len(encoded)))
            # Packed offsets are relative to the payload, which stays identical.
            shutil.copyfileobj(original, changed)
    return output


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--app-root', required=True)
    parser.add_argument('--bundle', required=True)
    parser.add_argument('--output', required=True)
    args = parser.parse_args()
    print('Replacement completed in ' + str(replace(args.app_root, args.bundle, args.output)))
