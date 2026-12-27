#!/usr/bin/env python3
"""Read the launcher's literal dotenv subset without executing shell code."""
import os
from pathlib import Path
import re
import shlex
import sys


def read_env(path):
    values = {}
    path = Path(path)
    if not path.exists():
        return values
    if path.stat().st_size > 1024 * 1024:
        raise ValueError('Environment file exceeds 1 MiB')
    for number, line in enumerate(path.read_text().splitlines(), 1):
        line = line.strip()
        if not line or line.startswith('#'):
            continue
        if line.startswith('export '):
            line = line[7:].lstrip()
        match = re.fullmatch(r'([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)', line)
        if not match:
            raise ValueError(f'Environment line {number}: expected NAME=value')
        name, value = match.groups()
        if value.startswith(('"', "'")):
            try:
                parts = shlex.split(value, comments=True, posix=True)
            except ValueError:
                raise ValueError(f'Environment line {number}: invalid quoting') from None
            if len(parts) != 1:
                raise ValueError(f'Environment line {number}: expected one quoted value')
            value = parts[0]
        else:
            value = re.split(r'\s+#', value, maxsplit=1)[0].rstrip()
        # Compose performs interpolation; the launcher must not silently use a
        # different value. Require literal configuration for shared variables.
        if '$' in value or '`' in value:
            raise ValueError(f'Environment line {number}: use literal values; interpolation and shell commands are unsupported')
        values[name] = value
    return values


if __name__ == '__main__':
    try:
        for key, value in read_env(sys.argv[1]).items():
            if key not in os.environ:  # shell overrides agree with Compose
                print(f'export {key}={shlex.quote(value)}')
    except (OSError, UnicodeError, ValueError):
        print('Cannot read .env: use literal NAME=value entries (spaces may be quoted); no shell commands or interpolation.', file=sys.stderr)
        raise SystemExit(1)
