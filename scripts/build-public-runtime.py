#!/usr/bin/env python3
"""Build an AppImage launcher and distributable source/relink kit from pinned inputs."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import importlib.util
import json
from pathlib import Path
import shutil
import subprocess
import tarfile

ROOT=Path(__file__).resolve().parents[1]
spec=importlib.util.spec_from_file_location('provision',ROOT/'scripts/runtime-kit/provision.py')
provision=importlib.util.module_from_spec(spec);spec.loader.exec_module(provision)


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--output',type=Path,required=True)
    args=p.parse_args();out=args.output.resolve()
    if out.exists():raise ValueError('Use a new runtime output directory')
    out.mkdir(parents=True)
    kit=out/'source-kit'
    shutil.copytree(ROOT/'scripts/runtime-kit',kit,ignore=shutil.ignore_patterns('__pycache__'))
    shutil.copy2(ROOT/'scripts/runtime-source-lock.json',kit/'source-lock.json')
    shutil.copy2(ROOT/'scripts/runtime-toolchain-lock.json',kit/'toolchain-lock.json')
    sources=kit/'sources';sources.mkdir()
    source_specs=json.loads((kit/'source-lock.json').read_text())
    with ThreadPoolExecutor(max_workers=8) as pool:
        list(pool.map(lambda spec:provision.fetch(spec,sources),source_specs))
    notices=kit/'notices';notices.mkdir()
    for path in sources.iterdir():
        if path.name.startswith('GCC-'):
            shutil.copy2(path,notices/path.name);continue
        with tarfile.open(path) as archive:
            for member in archive:
                name=Path(member.name)
                if member.isfile() and (name.name.lower().startswith(('license','copying','copyright','lgpl')) or name.name=='zlib.h'):
                    if name.is_absolute() or '..' in name.parts:raise ValueError('Unsafe source notice path')
                    dest=notices/path.name/name;dest.parent.mkdir(parents=True,exist_ok=True)
                    dest.write_bytes(archive.extractfile(member).read())
    image=provision.provision(kit,out/'toolchain-cache')
    subprocess.run(['docker','run','--rm','--network','none','-v',str(kit)+':/kit',image,'bash','/kit/rebuild.sh'],check=True)
    # Only companion libraries/headers are distributed, not the OS or compiler.
    subprocess.run(['docker','run','--rm','--network','none','-v',str(kit)+':/kit',image,'sh','-c',
        'mkdir -p /kit/link-libraries; cp -L /usr/lib/libzstd.a /usr/lib/libz.a /usr/lib/libmimalloc.a /usr/lib/libc.a /kit/link-libraries/; '
        'cp /usr/include/zstd*.h /usr/include/zlib.h /usr/include/zconf.h /usr/include/mimalloc*.h /kit/link-libraries/; '
        'chmod -R a+rX /kit/link-libraries'],check=True)
    runtime=kit/'out/runtime-x86_64'
    shutil.copy2(runtime,out/'runtime-x86_64')
    # The source distribution deliberately excludes toolchain binary packages.
    receipt={'runtime_sha256':hashlib.sha256(runtime.read_bytes()).hexdigest(),
             'source_lock_sha256':hashlib.sha256((kit/'source-lock.json').read_bytes()).hexdigest(),
             'toolchain_lock_sha256':hashlib.sha256((kit/'toolchain-lock.json').read_bytes()).hexdigest()}
    (kit/'build-receipt.json').write_text(json.dumps(receipt,indent=2)+'\n')
    (out/'runtime-manifest.json').write_text(json.dumps(receipt,indent=2)+'\n')
    with tarfile.open(out/'source-kit.tar.gz','w:gz') as archive:
        for path in sorted(kit.iterdir()):
            if path.name=='out':continue
            archive.add(path,arcname='spockify-runtime-source/'+path.name)
    print('Built runtime and source/relink kit; independent modification/repack verification still required.')


if __name__=='__main__':main()
