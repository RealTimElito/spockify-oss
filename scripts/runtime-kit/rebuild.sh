#!/bin/bash
set -euo pipefail
# Run inside the provisioned, pinned toolchain container with networking disabled.
KIT="$(cd "$(dirname "$0")" && pwd)"
BUILD="$(mktemp -d /tmp/spockify-runtime.XXXXXX)"
trap 'chmod -R a+rX "$KIT/out" 2>/dev/null || true' EXIT
mkdir -p "$KIT/out" "$BUILD/fuse" "$BUILD/squash" "$BUILD/runtime"
tar xf "$KIT/sources/libfuse.tar.xz" -C "$BUILD/fuse" --strip-components=1
tar xf "$KIT/sources/squashfuse.tar.gz" -C "$BUILD/squash" --strip-components=1
tar xf "$KIT/sources/runtime.tar.gz" -C "$BUILD/runtime" --strip-components=1
# Reuse the shipped companion link inputs when rebuilding an extracted kit.
if [[ -d "$KIT/link-libraries" ]]; then
  cp "$KIT/link-libraries/"*.a /usr/lib/
  cp "$KIT/link-libraries/"*.h /usr/include/
fi
cd "$BUILD/fuse"
patch -p1 < "$BUILD/runtime/patches/libfuse/mount.c.diff"
sed -i '1i /* Modified by Spockify contributors on 2026-12-26: applied the AppImage type2-runtime mount.c patch from fedfad51. Original copyright and license remain below. */' lib/mount.c
# Optional consumer patch demonstrates modification/relinking without changing payload.
if [[ -n "${SPOCKIFY_FUSE_PATCH:-}" ]]; then patch -p1 < "$SPOCKIFY_FUSE_PATCH"; fi
CFLAGS="-ffile-prefix-map=$BUILD=." meson setup --prefix=/usr --default-library=static build
ninja -C build -j4 install
cd "$BUILD/squash"
export CFLAGS="-ffunction-sections -fdata-sections -Os -ffile-prefix-map=$BUILD=."
./autogen.sh
./configure LDFLAGS=-static
make -j4
make install
install -m644 ./*.h /usr/local/include/squashfuse/
cd "$BUILD/runtime"
printf '%s\n' 'spockify-rebuild-fedfad51acc2860b2916a1eef32ba4a500ff31ef' > src/runtime/version
bash scripts/build-runtime.sh
cp out/runtime-x86_64 "$KIT/out/"
cp out/runtime-x86_64.debug "$KIT/out/"
apk info -vv > "$KIT/out/toolchain-packages.txt"
sha256sum "$KIT/out/runtime-x86_64" > "$KIT/out/runtime.sha256"
