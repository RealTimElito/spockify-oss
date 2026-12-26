#!/usr/bin/env python3
"""Provision the pinned external toolchain; it is not redistributed in the kit."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
from pathlib import Path
import subprocess
import urllib.request


def fetch(spec, directory):
    path = directory/spec['name']
    if not path.exists():
        with urllib.request.urlopen(spec['url'], timeout=90) as response:
            path.write_bytes(response.read())
    if hashlib.sha256(path.read_bytes()).hexdigest() != spec['sha256']:
        raise ValueError('Input digest mismatch: '+spec['name'])
    return path


def provision(kit, cache):
    lock_path = kit/'toolchain-lock.json'
    lock = json.loads(lock_path.read_text())
    cache.mkdir(parents=True, exist_ok=True)
    apks = cache/'apks'; apks.mkdir(exist_ok=True)
    with ThreadPoolExecutor(max_workers=8) as pool:
        list(pool.map(lambda spec: fetch(spec, apks), lock['packages']))
    # Docker's package verification remains enabled in addition to digest pins.
    (cache/'Dockerfile').write_text('FROM '+lock['image']+'\nCOPY apks /apks\nRUN apk add --no-network /apks/*.apk\n')
    image = 'spockify-runtime-toolchain:'+hashlib.sha256(lock_path.read_bytes()).hexdigest()[:16]
    subprocess.run(['docker','build','--network','none','-t',image,str(cache)],check=True)
    return image


if __name__ == '__main__':
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--cache',type=Path,required=True)
    args=p.parse_args()
    print(provision(Path(__file__).resolve().parent,args.cache.resolve()))
