#!/usr/bin/env python3
"""Replace an AppImage launcher, preserving the original SquashFS payload."""
import argparse
import hashlib
from pathlib import Path
import subprocess

p=argparse.ArgumentParser(description=__doc__)
p.add_argument('original',type=Path);p.add_argument('runtime',type=Path);p.add_argument('output',type=Path)
a=p.parse_args()
if a.output.exists():raise ValueError('Use a new output file')
offset=int(subprocess.check_output([str(a.original.resolve()),'--appimage-offset'],text=True).strip())
original=a.original.read_bytes();runtime=a.runtime.read_bytes()
if offset<=0 or original[offset:offset+4]!=b'hsqs':raise ValueError('Invalid SquashFS offset')
if runtime[8:11]!=b'AI\x02':raise ValueError('Not a type 2 AppImage runtime')
payload=original[offset:]
with a.output.open('xb') as f:f.write(runtime);f.write(payload)
a.output.chmod(0o755)
assert hashlib.sha256(a.output.read_bytes()[len(runtime):]).digest()==hashlib.sha256(payload).digest()
print('Replaced runtime; SquashFS payload SHA-256:',hashlib.sha256(payload).hexdigest())
