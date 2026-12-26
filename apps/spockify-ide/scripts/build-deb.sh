#!/usr/bin/env bash
# Build a Debian package (amd64/arm64) from the Spockify IDE AppDir.
#
# Prereq: AppDir from build-appimage.sh (same tree the AppImage packs).
#   apps/spockify-ide/build/Spockify-IDE.AppDir
#
# Output:
#   apps/spockify-ide/build/Spockify-IDE_<spockifyIdeVersion>_<debArch>.deb
# Filename / Debian Version use the Spockify extension version; code-oss
# productVersion stays inside the installed app (product.json).
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck disable=SC1091
source "${SCRIPT_DIR}/lib.sh"

ROOT="$(cd "${SCRIPT_DIR}/../../.." && pwd)"
IDE="${ROOT}/apps/spockify-ide"
OUT_DIR="${IDE}/build"
APPDIR="${OUT_DIR}/Spockify-IDE.AppDir"
VENDOR="${IDE}/vendor/code-oss"
STAGE=""

usage() {
  cat <<'EOF'
Usage: build-deb.sh [options]

  --appdir PATH   AppDir to package (default: build/Spockify-IDE.AppDir)
  -h, --help      Show help

Installs under /usr/share/spockify-ide with /usr/bin/spockify-ide,
desktop entry, and icon. Requires dpkg-deb (and fakeroot when not root).
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --appdir) APPDIR="$(readlink -f "$2")"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage >&2; exit 1 ;;
  esac
done

HOST_ARCH="$(uname -m)"
case "$HOST_ARCH" in
  x86_64) DEB_ARCH="amd64"; APPIMAGE_ARCH="x86_64" ;;
  aarch64|arm64) DEB_ARCH="arm64"; APPIMAGE_ARCH="aarch64" ;;
  *)
    echo "Unsupported host arch: ${HOST_ARCH}" >&2
    exit 1
    ;;
esac

if [[ ! -d "${APPDIR}/usr/share/spockify-ide" ]]; then
  echo "Missing AppDir at ${APPDIR}. Run build-appimage.sh first." >&2
  exit 1
fi

if ! command -v dpkg-deb >/dev/null 2>&1; then
  echo "dpkg-deb not found (install dpkg-dev)" >&2
  exit 1
fi

SPOCKIFY_PKG="${ROOT}/extensions/spockify/package.json"
PRODUCT_VERSION=""
if [[ -f "${VENDOR}/package.json" ]]; then
  PRODUCT_VERSION="$(spockify_json_get "${VENDOR}/package.json" 'j.version')"
fi
if [[ -f "$SPOCKIFY_PKG" ]]; then
  VERSION="$(spockify_json_get "${SPOCKIFY_PKG}" 'j.version')"
elif [[ -f "${APPDIR}/usr/share/spockify-ide/resources/app/extensions/spockify/package.json" ]]; then
  VERSION="$(spockify_json_get "${APPDIR}/usr/share/spockify-ide/resources/app/extensions/spockify/package.json" 'j.version')"
else
  # Fallback: parse version from existing AppImage name in build/
  VERSION="$(
    ls -1 "${OUT_DIR}"/Spockify-IDE-*-"${APPIMAGE_ARCH}".AppImage 2>/dev/null \
      | head -1 \
      | sed -n "s|.*/Spockify-IDE-\(.*\)-${APPIMAGE_ARCH}\\.AppImage|\\1|p"
  )"
fi
if [[ -z "${VERSION:-}" ]]; then
  echo "Could not determine Spockify IDE (extension) version for .deb filename" >&2
  exit 1
fi

DEB_NAME="Spockify-IDE_${VERSION}_${DEB_ARCH}.deb"
PKG_ROOT_NAME="spockify-ide"
MAINTAINER="Spockify <hello@spockify.eu>"

cleanup() {
  if [[ -n "$STAGE" && -d "$STAGE" ]]; then
    rm -rf "$STAGE"
  fi
}
trap cleanup EXIT

STAGE="$(mktemp -d "${OUT_DIR}/deb-stage.XXXXXX")"
mkdir -p \
  "${STAGE}/DEBIAN" \
  "${STAGE}/usr/bin" \
  "${STAGE}/usr/share/applications" \
  "${STAGE}/usr/share/icons/hicolor/512x512/apps" \
  "${STAGE}/usr/share/doc/${PKG_ROOT_NAME}"

ICON_DIR="${IDE}/product/icons"
if [[ ! -f "${ICON_DIR}/spockify-ide-512.png" ]]; then
  "${IDE}/scripts/prepare-icons.sh" || true
fi

echo "== stage package tree from AppDir =="
if command -v rsync >/dev/null 2>&1; then
  rsync -a --delete \
    "${APPDIR}/usr/share/spockify-ide/" \
    "${STAGE}/usr/share/spockify-ide/"
else
  mkdir -p "${STAGE}/usr/share/spockify-ide"
  cp -a "${APPDIR}/usr/share/spockify-ide/." "${STAGE}/usr/share/spockify-ide/"
fi

# mktemp/umask can leave staged files as 600; package world-readable tree.
# product.json must be 644 or non-root users get EACCES at launch.
echo "== normalize install-tree permissions =="
find "${STAGE}/usr/share/spockify-ide" -type d -exec chmod 755 {} +
find "${STAGE}/usr/share/spockify-ide" -type f -exec chmod 644 {} +
# Restore execute bits on binaries / helpers (chmod 644 above strips them).
for f in   "${STAGE}/usr/share/spockify-ide/spockify-ide"   "${STAGE}/usr/share/spockify-ide/code-oss"   "${STAGE}/usr/share/spockify-ide/chrome-sandbox"   "${STAGE}/usr/share/spockify-ide/chrome_crashpad_handler"   "${STAGE}/usr/bin/spockify-ide"
do
  [[ -e "$f" ]] && chmod 755 "$f" || true
done
# Nested helpers under resources.
if [[ -d "${STAGE}/usr/share/spockify-ide/resources/helpers" ]]; then
  find "${STAGE}/usr/share/spockify-ide/resources/helpers" -type f -exec chmod 755 {} +
fi
# Re-apply +x for files that were executable in the AppDir source.
while IFS= read -r -d '' src; do
  rel="${src#"${APPDIR}/usr/share/spockify-ide/"}"
  dst="${STAGE}/usr/share/spockify-ide/${rel}"
  if [[ -f "$dst" ]]; then
    chmod 755 "$dst" || true
  fi
done < <(find "${APPDIR}/usr/share/spockify-ide" -type f -perm -111 -print0)

# chrome-sandbox: package as 755; postinst sets setuid 4755 as root.
if [[ -e "${STAGE}/usr/share/spockify-ide/chrome-sandbox" ]]; then
  chmod 755 "${STAGE}/usr/share/spockify-ide/chrome-sandbox"
fi

# Explicitly ensure product.json is world-readable.
PRODUCT_JSON="${STAGE}/usr/share/spockify-ide/resources/app/product.json"
if [[ -f "$PRODUCT_JSON" ]]; then
  chmod 644 "$PRODUCT_JSON"
  echo "product.json mode: $(stat -c '%a' "$PRODUCT_JSON")"
fi

# Launcher retains Electron sandboxing; postinst configures the packaged sandbox.
cat > "${STAGE}/usr/bin/spockify-ide" << 'EOF'
#!/bin/bash
set -euo pipefail
BIN="/usr/share/spockify-ide/spockify-ide"
if [[ ! -x "$BIN" ]]; then
  BIN="/usr/share/spockify-ide/code-oss"
fi
SANDBOX="/usr/share/spockify-ide/chrome-sandbox"
BUNDLED_BWRAP="/usr/share/spockify-ide/resources/helpers/bwrap"
if [[ -x "$BUNDLED_BWRAP" ]]; then
  export SPOCKIFY_BWRAP_BUNDLED="$BUNDLED_BWRAP"
fi
export ELECTRON_FORCE_IS_PACKAGED="${ELECTRON_FORCE_IS_PACKAGED:-1}"
# Do not silently disable sandboxing when a host is misconfigured.
exec "$BIN" "$@"
EOF
chmod 755 "${STAGE}/usr/bin/spockify-ide"

# Install Spockify logo at multiple hicolor sizes (desktop / dock).
for sz in 16 24 32 48 64 128 256 512; do
  src="${APPDIR}/usr/share/icons/hicolor/${sz}x${sz}/apps/spockify-ide.png"
  if [[ ! -f "$src" && -f "${ICON_DIR}/spockify-ide-${sz}.png" ]]; then
    src="${ICON_DIR}/spockify-ide-${sz}.png"
  fi
  if [[ -f "$src" ]]; then
    mkdir -p "${STAGE}/usr/share/icons/hicolor/${sz}x${sz}/apps"
    cp -a "$src" "${STAGE}/usr/share/icons/hicolor/${sz}x${sz}/apps/spockify-ide.png"
  fi
done
ICON_SRC="${STAGE}/usr/share/icons/hicolor/512x512/apps/spockify-ide.png"
if [[ ! -f "$ICON_SRC" ]]; then
  ICON_SRC="${APPDIR}/spockify-ide.png"
  mkdir -p "${STAGE}/usr/share/icons/hicolor/512x512/apps"
  cp -a "$ICON_SRC" "${STAGE}/usr/share/icons/hicolor/512x512/apps/spockify-ide.png"
fi

DESKTOP_SRC="${APPDIR}/usr/share/applications/spockify-ide.desktop"
if [[ -f "$DESKTOP_SRC" ]]; then
  cp -a "$DESKTOP_SRC" "${STAGE}/usr/share/applications/spockify-ide.desktop"
else
  cat > "${STAGE}/usr/share/applications/spockify-ide.desktop" << EOF
[Desktop Entry]
Name=Spockify IDE
Comment=Spockify IDE — code-oss with OSS Remote SSH
GenericName=Text Editor
Exec=spockify-ide %F
Icon=spockify-ide
Type=Application
StartupNotify=false
StartupWMClass=Spockify IDE
Categories=TextEditor;Development;IDE;
MimeType=application/x-spockify-ide-workspace;
Keywords=spockify;vscode;code-oss;
EOF
fi

cat > "${STAGE}/usr/share/doc/${PKG_ROOT_NAME}/copyright" << EOF
Spockify IDE combines separately licensed components.
The Spockify extension and runtime packages retain their own MIT LICENSE files
under /usr/share/spockify-ide/resources/app/extensions/spockify.
Code OSS retains its upstream LICENSE.txt and ThirdPartyNotices.txt under
/usr/share/spockify-ide/resources/app. Electron/Chromium notices remain in
/usr/share/spockify-ide/LICENSE*.
Remote SSH and its dependency notices are under
/usr/share/spockify-ide/resources/app/extensions/open-remote-ssh.
See the accompanying release SBOM for component and notice inventory.
No blanket MIT license or trademark grant applies to this combined distribution.
EOF

# Installed size in KiB (Debian control Installed-Size).
INSTALLED_SIZE="$(du -sk "${STAGE}/usr" | awk '{print $1}')"

cat > "${STAGE}/DEBIAN/control" << EOF
Package: ${PKG_ROOT_NAME}
Version: ${VERSION}
Architecture: ${DEB_ARCH}
Maintainer: ${MAINTAINER}
Installed-Size: ${INSTALLED_SIZE}
Section: devel
Priority: optional
Homepage: https://spockify.eu/ide
Depends: ca-certificates, libasound2t64 | libasound2, libatk-bridge2.0-0t64 | libatk-bridge2.0-0, libatk1.0-0t64 | libatk1.0-0, libc6, libcairo2, libcups2t64 | libcups2, libdbus-1-3, libdrm2, libexpat1, libgbm1, libglib2.0-0t64 | libglib2.0-0, libgtk-3-0t64 | libgtk-3-0, libnspr4, libnss3, libpango-1.0-0, libx11-6, libxcb1, libxcomposite1, libxdamage1, libxext6, libxfixes3, libxkbfile1, libxrandr2, libsecret-1-0, xdg-utils
Recommends: libvulkan1, fonts-liberation, bubblewrap
Description: Spockify IDE (Code-OSS + Spockify AI)
 Spockify IDE is a desktop coding environment based on Code-OSS,
 with Spockify AI, Remote SSH (REH), and Open VSX.
EOF

cat > "${STAGE}/DEBIAN/postinst" << 'EOF'
#!/bin/bash
set -e
SANDBOX="/usr/share/spockify-ide/chrome-sandbox"
if [[ -e "$SANDBOX" ]]; then
  chown root:root "$SANDBOX" || true
  chmod 4755 "$SANDBOX" || true
fi
if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database -q /usr/share/applications || true
fi
if command -v gtk-update-icon-cache >/dev/null 2>&1; then
  gtk-update-icon-cache -q /usr/share/icons/hicolor 2>/dev/null || true
fi
EOF
chmod 755 "${STAGE}/DEBIAN/postinst"

cat > "${STAGE}/DEBIAN/postrm" << 'EOF'
#!/bin/bash
set -e
if [[ "$1" = "remove" || "$1" = "purge" ]]; then
  if command -v update-desktop-database >/dev/null 2>&1; then
    update-desktop-database -q /usr/share/applications || true
  fi
fi
EOF
chmod 755 "${STAGE}/DEBIAN/postrm"

echo "== pack ${DEB_NAME} =="
mkdir -p "$OUT_DIR"
rm -f "${OUT_DIR}/${DEB_NAME}"

if [[ "$(id -u)" -eq 0 ]]; then
  dpkg-deb --root-owner-group --build "$STAGE" "${OUT_DIR}/${DEB_NAME}"
elif command -v fakeroot >/dev/null 2>&1; then
  fakeroot dpkg-deb --root-owner-group --build "$STAGE" "${OUT_DIR}/${DEB_NAME}"
else
  echo "Need root or fakeroot to build the .deb" >&2
  exit 1
fi

SIZE="$(du -h "${OUT_DIR}/${DEB_NAME}" | awk '{print $1}')"
SHA="$(sha256sum "${OUT_DIR}/${DEB_NAME}" | awk '{print $1}')"
ln -sfn "${DEB_NAME}" "${OUT_DIR}/Spockify-IDE.deb"
# One-release compat: old productVersion filename → new artifact.
if [[ -n "${PRODUCT_VERSION}" && "${PRODUCT_VERSION}" != "${VERSION}" ]]; then
  ln -sfn "${DEB_NAME}" "${OUT_DIR}/Spockify-IDE_${PRODUCT_VERSION}_${DEB_ARCH}.deb"
fi

echo
echo "Built: ${OUT_DIR}/${DEB_NAME}"
echo "Also:  ${OUT_DIR}/Spockify-IDE.deb -> ${DEB_NAME}"
echo "Arch:  ${DEB_ARCH} (host ${HOST_ARCH})"
echo "Spockify (filename/Version): ${VERSION}"
if [[ -n "${PRODUCT_VERSION}" ]]; then
  echo "productVersion (in-app): ${PRODUCT_VERSION}"
fi
echo "Size:  ${SIZE}"
echo "SHA256: ${SHA}"
echo
echo "Install:"
echo "  sudo dpkg -i ${OUT_DIR}/${DEB_NAME}"
echo "  sudo apt-get install -f   # if deps missing"
