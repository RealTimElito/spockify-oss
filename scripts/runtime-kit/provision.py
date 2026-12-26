#!/usr/bin/env python3
"""Provision the pinned external toolchain; it is not redistributed in the kit."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
from pathlib import Path
import subprocess
import time
import urllib.error
import urllib.request


def fetch(spec, directory):
    path = directory/spec['name']
    if not path.exists():
        for attempt in range(4):
            try:
                with urllib.request.urlopen(spec['url'], timeout=90) as response:
                    data = response.read()
                break
            except urllib.error.HTTPError as error:
                if error.code not in (429, 500, 502, 503, 504) or attempt == 3:
                    raise
            except (urllib.error.URLError, TimeoutError, ConnectionError):
                if attempt == 3:
                    raise
            print(f'Retrying pinned download {spec["name"]} ({attempt+1}/3)', flush=True)
            time.sleep(2**attempt)
        # Never retain partial downloads, or retry/replace a digest mismatch.
        if hashlib.sha256(data).hexdigest() != spec['sha256']:
            raise ValueError('Input digest mismatch: '+spec['name'])
        path.write_bytes(data)
    if hashlib.sha256(path.read_bytes()).hexdigest() != spec['sha256']:
        raise ValueError('Input digest mismatch: '+spec['name'])
    return path


def provision(kit, cache):
    lock_path = kit/'toolchain-lock.json'
    lock = json.loads(lock_path.read_text())
    cache.mkdir(parents=True, exist_ok=True)
    apks = cache/'apks'; apks.mkdir(exist_ok=True)
    with ThreadPoolExecutor(max_workers=4) as pool:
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
