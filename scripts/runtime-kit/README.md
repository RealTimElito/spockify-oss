# AppImage runtime source and relinking materials

This kit accompanies the Spockify AppImage from the same release. The launcher
uses libfuse 3.15.0 under LGPL-2.1, with the upstream type2-runtime mount patch.
Its complete source, patch, license and modification record are provided here.
The Spockify application payload keeps its separate component licenses. You may
modify the LGPL library and reverse engineer the launcher to debug those changes;
no Spockify term restricts these LGPL rights. No trademark license is granted.

`sources/` contains complete upstream source archives, pinned in source-lock.json.
`link-libraries/` supplies the exact permissively licensed companion static link
inputs and headers. `notices/` retains their licenses, including the compiler
runtime exception where applicable. Supplemental upstream source archives are
included for those companions; Alpine package revisions are recorded in the lock.
The upstream libfuse patch is inside runtime.tar.gz. Our build applies that patch,
sets a distinct runtime version string and accepts an optional consumer patch.
These integration changes are dated 2026-12-26 and do not claim upstream authorship.

The OS/compiler toolchain is acquired separately; its image and packages are
**not redistributed in this kit**. Python 3, Docker, an x86_64 Linux host and network
access are needed for initial provisioning. Provision into a directory outside
this kit:

```sh
python3 provision.py --cache /path/to/toolchain-cache
```

The final output line names the pinned toolchain image. Once provisioned, the
actual source rebuild and relink run without networking:

```sh
docker run --rm --network none -v "$PWD:/kit" IMAGE_FROM_PREVIOUS_STEP bash /kit/rebuild.sh
```

The result is `out/runtime-x86_64`. To modify libfuse, provide a unified patch
relative to its source root and repeat with
`-e SPOCKIFY_FUSE_PATCH=/kit/my-fuse.patch`. The complete source may also be unpacked
and edited directly; update the rebuild input accordingly. Source lock hashes
record the released inputs, not a restriction on your modifications.

To replace the runtime while preserving the original application's SquashFS
payload, run:

```sh
python3 repack.py /path/to/Spockify-IDE.AppImage out/runtime-x86_64 /path/to/modified.AppImage
/path/to/modified.AppImage --appimage-extract
```

`repack.py` uses the original AppImage's reported payload offset, replaces only the
launcher bytes, and verifies that the complete SquashFS payload is unchanged.
User-modified output has a different checksum and is not an official release.
