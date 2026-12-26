#!/usr/bin/env bash
# Build a Linux AppImage of Spockify IDE from vendored code-oss (WS-F).
#
# Host arch must match the target AppImage arch (no cross-compile here).
#   x86_64  -> Spockify-IDE-*-x86_64.AppImage   (Ubuntu laptop)
#   aarch64 -> Spockify-IDE-*-aarch64.AppImage  (e.g. Spark)
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck disable=SC1091
source "${SCRIPT_DIR}/lib.sh"

ROOT="$(cd "${SCRIPT_DIR}/../../.." && pwd)"
IDE="${ROOT}/apps/spockify-ide"
VENDOR="${IDE}/vendor/code-oss"
OUT_DIR="${IDE}/build"
SKIP_GULP=0
SKIP_BOOTSTRAP=0
WITH_SPOCKIFY_AI=1
MINIFIED=0
KEEP_PACKAGE=0

export HUSKY=0

usage() {
  cat <<'EOF'
Usage: build-appimage.sh [options]

  --skip-gulp          Reuse existing vendor/VSCode-linux-* tree (skip gulp)
  --skip-bootstrap     Do not re-run product overlay / wire-remote-ssh
  --with-spockify-ai   Inject extensions/spockify (default: on)
  --no-spockify-ai     Skip Spockify AI extension inject
  --min                Use gulp vscode-linux-*-min (smaller, slower compile)
  --keep-package       Keep vendor/VSCode-linux-* after AppImage is built
  -h, --help           Show help

Prereqs: Node 24.18.x, npm ci already done in vendor/code-oss,
         libxkbfile-dev, libsecret-1-dev, fuse (libfuse2) for AppImage run.
         Spockify AI: compile extensions/spockify + packages/spockify-ide-client.
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --skip-gulp) SKIP_GULP=1; shift ;;
    --skip-bootstrap) SKIP_BOOTSTRAP=1; shift ;;
    --with-spockify-ai) WITH_SPOCKIFY_AI=1; shift ;;
    --no-spockify-ai) WITH_SPOCKIFY_AI=0; shift ;;
    --min) MINIFIED=1; shift ;;
    --keep-package) KEEP_PACKAGE=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage >&2; exit 1 ;;
  esac
done

HOST_ARCH="$(uname -m)"
case "$HOST_ARCH" in
  x86_64)
    GULP_ARCH="x64"
    APPIMAGE_ARCH="x86_64"
    ;;
  aarch64|arm64)
    GULP_ARCH="arm64"
    APPIMAGE_ARCH="aarch64"
    ;;
  armv7l|armhf)
    GULP_ARCH="armhf"
    APPIMAGE_ARCH="armhf"
    ;;
  *)
    echo "Unsupported host arch: ${HOST_ARCH}" >&2
    exit 1
    ;;
esac

NODE_VER="$(node -v 2>/dev/null || true)"
if [[ "$NODE_VER" != v24.18.* ]]; then
  echo "code-oss expects Node 24.18.x (got ${NODE_VER:-none}). See apps/spockify-ide/README.md" >&2
  exit 1
fi

if [[ ! -d "$VENDOR" || ! -f "${VENDOR}/package.json" ]]; then
  echo "Missing vendor/code-oss. Run: ./apps/spockify-ide/scripts/fetch-code-oss.sh" >&2
  exit 1
fi
if [[ ! -d "${VENDOR}/node_modules" ]]; then
  echo "Missing vendor/code-oss/node_modules. Run npm ci inside vendor/code-oss first." >&2
  exit 1
fi

PACKAGE_DIR="${IDE}/vendor/VSCode-linux-${GULP_ARCH}"
# Public artifact filename uses Spockify extension version (release axis).
# code-oss / product.json version stays inside the app (productVersion).
SPOCKIFY_PKG="${ROOT}/extensions/spockify/package.json"
PRODUCT_VERSION="$(spockify_json_get "${VENDOR}/package.json" 'j.version')"
if [[ -f "$SPOCKIFY_PKG" ]]; then
  VERSION="$(spockify_json_get "${SPOCKIFY_PKG}" 'j.version')"
else
  VERSION="$PRODUCT_VERSION"
  echo "WARN: ${SPOCKIFY_PKG} missing; falling back to productVersion ${VERSION}" >&2
fi
APPIMAGE_NAME="Spockify-IDE-${VERSION}-${APPIMAGE_ARCH}.AppImage"
APPDIR="${OUT_DIR}/Spockify-IDE.AppDir"
TOOLS_DIR="${OUT_DIR}/tools"
APPIMAGETOOL="${TOOLS_DIR}/appimagetool-${APPIMAGE_ARCH}.AppImage"
LINK_PATH="${VENDOR}/extensions/open-remote-ssh"
STASHED_LINK=0

cleanup() {
  if [[ "$STASHED_LINK" -eq 1 ]]; then
    if [[ ! -e "$LINK_PATH" && -n "${REMOTE_SSH_TARGET:-}" ]]; then
      ln -s "$REMOTE_SSH_TARGET" "$LINK_PATH" || true
      echo "Restored open-remote-ssh symlink"
    fi
  fi
}
trap cleanup EXIT

echo "== host arch: ${HOST_ARCH} (gulp=${GULP_ARCH}, AppImage=${APPIMAGE_ARCH}) =="

if [[ "$SKIP_BOOTSTRAP" -eq 0 ]]; then
  echo "== bootstrap (overlay + remote-ssh build) =="
  "${IDE}/scripts/bootstrap-shell.sh"
fi

# Stash symlink so gulp/vsce does not walk into upstream node_modules.
if [[ -L "$LINK_PATH" ]]; then
  REMOTE_SSH_TARGET="$(readlink -f "$LINK_PATH")"
  echo "== stashing open-remote-ssh symlink during gulp =="
  rm -f "$LINK_PATH"
  STASHED_LINK=1
elif [[ -e "$LINK_PATH" ]]; then
  echo "extensions/open-remote-ssh exists but is not a symlink; move it aside before packaging." >&2
  exit 1
fi

if [[ "$SKIP_GULP" -eq 0 ]]; then
  GULP_TASK="vscode-linux-${GULP_ARCH}"
  if [[ "$MINIFIED" -eq 1 ]]; then GULP_TASK="${GULP_TASK}-min"; fi
  echo "== gulp ${GULP_TASK} (long) =="
  (
    cd "$VENDOR"
    npm run gulp -- "${GULP_TASK}"
  )
else
  echo "== skip gulp (reuse ${PACKAGE_DIR}) =="
fi

if [[ ! -d "$PACKAGE_DIR" ]]; then
  echo "Expected package at ${PACKAGE_DIR} after gulp" >&2
  exit 1
fi

BINARY="${PACKAGE_DIR}/spockify-ide"
if [[ ! -x "$BINARY" ]]; then
  # Fallback: applicationName might not have been applied
  if [[ -x "${PACKAGE_DIR}/code-oss" ]]; then
    BINARY="${PACKAGE_DIR}/code-oss"
  else
    echo "No spockify-ide/code-oss binary in ${PACKAGE_DIR}" >&2
    ls -la "$PACKAGE_DIR" | head -30 >&2
    exit 1
  fi
fi

cp "${IDE}/LICENSE" "${PACKAGE_DIR}/Spockify-desktop-LICENSE"
cp -a "${TOOLS_DIR}/runtime-notices" "${PACKAGE_DIR}/runtime-notices"
cp "${TOOLS_DIR}/AppImage-runtime-LICENSE" "${PACKAGE_DIR}/AppImage-runtime-LICENSE"
cp "${IDE}/scripts/LGPL-LIBRARY-REPLACEMENT.md" "${PACKAGE_DIR}/LGPL-LIBRARY-REPLACEMENT.md"
cp "${IDE}/scripts/replace-jschardet.py" "${PACKAGE_DIR}/replace-jschardet.py"
# Preserve the complete, locked LGPL package's preferred sources and build recipe.
# Its executable bundle is unpacked; the supplied helper updates ASAR size metadata.
mkdir -p "${PACKAGE_DIR}/resources/app/node_modules.asar.unpacked/jschardet"
cp -an "${VENDOR}/node_modules/jschardet/." "${PACKAGE_DIR}/resources/app/node_modules.asar.unpacked/jschardet/"

INJECT_ARGS=(--package-root "$PACKAGE_DIR")
if [[ "$WITH_SPOCKIFY_AI" -eq 1 ]]; then
  INJECT_ARGS+=(--with-spockify-ai)
else
  INJECT_ARGS+=(--no-spockify-ai)
fi
"${IDE}/scripts/inject-bundled-extensions.sh" "${INJECT_ARGS[@]}"

# Restore symlink early so cleanup is a no-op for the rest
if [[ "$STASHED_LINK" -eq 1 && -n "${REMOTE_SSH_TARGET:-}" ]]; then
  ln -sfn "$REMOTE_SSH_TARGET" "$LINK_PATH"
  STASHED_LINK=0
  echo "Restored open-remote-ssh symlink"
fi

echo "== brand icons (Spockify logo) =="
ICON_DIR="${IDE}/product/icons"
if [[ ! -f "${ICON_DIR}/spockify-ide-512.png" || ! -f "${ICON_DIR}/code-icon.svg" ]]; then
  "${IDE}/scripts/prepare-icons.sh"
fi
# Electron window icon (main process reads resources/linux/code.png under appRoot).
ELECTRON_ICON_DST="${PACKAGE_DIR}/resources/app/resources/linux"
mkdir -p "$ELECTRON_ICON_DST"
cp -a "${ICON_DIR}/code.png" "${ELECTRON_ICON_DST}/code.png"
# Also keep vendor tree in sync for --skip-gulp rebuilds / local launches.
mkdir -p "${VENDOR}/resources/linux"
cp -a "${ICON_DIR}/code.png" "${VENDOR}/resources/linux/code.png"
# In-app workbench logos (titlebar, about, letterpress, welcome, auth).
"${IDE}/scripts/brand-workbench-media.sh" --package-root "$PACKAGE_DIR" --also-src

echo "== assemble AppDir =="
mkdir -p "$OUT_DIR" "$TOOLS_DIR"
rm -rf "$APPDIR"
mkdir -p \
  "${APPDIR}/usr/share/spockify-ide" \
  "${APPDIR}/usr/share/applications" \
  "${APPDIR}/usr/share/icons/hicolor/512x512/apps" \
  "${APPDIR}/usr/bin"

# Prefer rsync if present (faster); else cp -a
if command -v rsync >/dev/null 2>&1; then
  rsync -a --delete "${PACKAGE_DIR}/" "${APPDIR}/usr/share/spockify-ide/"
else
  cp -a "${PACKAGE_DIR}/." "${APPDIR}/usr/share/spockify-ide/"
fi

BIN_NAME="$(basename "$BINARY")"
ln -sfn "../share/spockify-ide/${BIN_NAME}" "${APPDIR}/usr/bin/spockify-ide"

# Desktop / AppImage icons — Spockify logo at multiple sizes.
for sz in 16 24 32 48 64 128 256 512; do
  src="${ICON_DIR}/spockify-ide-${sz}.png"
  if [[ -f "$src" ]]; then
    mkdir -p "${APPDIR}/usr/share/icons/hicolor/${sz}x${sz}/apps"
    cp -a "$src" "${APPDIR}/usr/share/icons/hicolor/${sz}x${sz}/apps/spockify-ide.png"
  fi
done
ICON_SRC="${ICON_DIR}/spockify-ide-512.png"
cp -a "$ICON_SRC" "${APPDIR}/usr/share/icons/hicolor/512x512/apps/spockify-ide.png"
cp -a "$ICON_SRC" "${APPDIR}/spockify-ide.png"
# AppImage thumbnail / .DirIcon
cp -a "$ICON_SRC" "${APPDIR}/.DirIcon"

cat > "${APPDIR}/spockify-ide.desktop" << EOF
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
cp -a "${APPDIR}/spockify-ide.desktop" "${APPDIR}/usr/share/applications/spockify-ide.desktop"

cat > "${APPDIR}/AppRun" << 'EOF'
#!/bin/bash
set -euo pipefail
HERE="$(dirname "$(readlink -f "$0")")"
BIN="${HERE}/usr/share/spockify-ide/spockify-ide"
if [[ ! -x "$BIN" ]]; then
  BIN="${HERE}/usr/share/spockify-ide/code-oss"
fi
# AppImage squashfs cannot honor chrome-sandbox setuid. A setuid bit may still
# appear on the helper, which makes Chromium try the SUID sandbox and FATAL with
# "The setuid sandbox is not running as root" / zygote Invalid argument (22).
# Keep Electron and GPU sandboxing enabled; unsupported hosts fail visibly.
export ELECTRON_FORCE_IS_PACKAGED="${ELECTRON_FORCE_IS_PACKAGED:-1}"
# Prefer host bwrap at runtime; expose bundled helper as fallback for OS sandbox.
BUNDLED_BWRAP="${HERE}/usr/share/spockify-ide/resources/helpers/bwrap"
if [[ -x "$BUNDLED_BWRAP" ]]; then
  export SPOCKIFY_BWRAP_BUNDLED="$BUNDLED_BWRAP"
fi
exec "$BIN" \
  "$@"
EOF
chmod +x "${APPDIR}/AppRun"

# Drop setuid on chrome-sandbox so nothing re-enables the SUID path by accident.
if [[ -e "${APPDIR}/usr/share/spockify-ide/chrome-sandbox" ]]; then
  chmod u-s,g-s "${APPDIR}/usr/share/spockify-ide/chrome-sandbox" || true
fi

# Use the host's supported bubblewrap package when optional isolation is enabled.
# Do not copy an unversioned host executable into a portable release.
echo "== fetch appimagetool (${APPIMAGE_ARCH}) =="
: "${SPOCKIFY_APPIMAGETOOL_SHA256:?Set the independently reviewed appimagetool SHA-256}"
case "$APPIMAGE_ARCH" in
  x86_64)
    APPIMAGETOOL_URL="https://github.com/AppImage/appimagetool/releases/download/continuous/appimagetool-x86_64.AppImage"
    ;;
  aarch64)
    APPIMAGETOOL_URL="https://github.com/AppImage/appimagetool/releases/download/continuous/appimagetool-aarch64.AppImage"
    ;;
  *)
    echo "No appimagetool URL for ${APPIMAGE_ARCH}; AppDir left at ${APPDIR}" >&2
    exit 1
    ;;
esac

if [[ ! -x "$APPIMAGETOOL" ]]; then
  curl -fsSL -o "$APPIMAGETOOL" "$APPIMAGETOOL_URL"
  chmod +x "$APPIMAGETOOL"
fi

echo "== pack AppImage =="
# Do not rely on the build user's UID or defer permission failures to users.
inaccessible_payload="$(find "$APPDIR" \( -type f ! -perm -004 -o -type d ! -perm -005 -o -type f -perm -100 ! -perm -001 \) -print -quit)"
if [[ -n "$inaccessible_payload" ]]; then
  echo "AppImage payload is not readable/traversable/executable by other users: $inaccessible_payload" >&2
  exit 1
fi
mkdir -p "$OUT_DIR"
rm -f "${OUT_DIR}/${APPIMAGE_NAME}"
echo "${SPOCKIFY_APPIMAGETOOL_SHA256}  ${APPIMAGETOOL}" | sha256sum --strict -c -

# ARCH tells appimagetool which runtime to embed
export ARCH="$APPIMAGE_ARCH"
# Prefer extract-and-run so FUSE is not required on the build host
if ! APPIMAGE_EXTRACT_AND_RUN=1 "$APPIMAGETOOL" --no-appstream --runtime-file "${SPOCKIFY_APPIMAGE_RUNTIME:?Supply the reviewed AppImage runtime}" "$APPDIR" "${OUT_DIR}/${APPIMAGE_NAME}"; then
  echo "appimagetool failed; AppDir retained at ${APPDIR}" >&2
  exit 1
fi

chmod +x "${OUT_DIR}/${APPIMAGE_NAME}"

# Convenience symlink without version/arch for one-command run docs
ln -sfn "${APPIMAGE_NAME}" "${OUT_DIR}/Spockify-IDE.AppImage"
# One-release compat: old productVersion filename → new artifact.
if [[ "${PRODUCT_VERSION}" != "${VERSION}" ]]; then
  ln -sfn "${APPIMAGE_NAME}" "${OUT_DIR}/Spockify-IDE-${PRODUCT_VERSION}-${APPIMAGE_ARCH}.AppImage"
fi

SIZE="$(du -h "${OUT_DIR}/${APPIMAGE_NAME}" | awk '{print $1}')"
echo
echo "Built: ${OUT_DIR}/${APPIMAGE_NAME}"
echo "Also:  ${OUT_DIR}/Spockify-IDE.AppImage -> ${APPIMAGE_NAME}"
echo "Arch:  ${APPIMAGE_ARCH} (host ${HOST_ARCH})"
echo "Spockify (filename): ${VERSION}"
echo "productVersion (in-app): ${PRODUCT_VERSION}"
echo "Size:  ${SIZE}"
echo
echo "Run on matching Ubuntu:"
echo "  chmod +x ${OUT_DIR}/Spockify-IDE.AppImage"
echo "  ${OUT_DIR}/Spockify-IDE.AppImage"
echo
echo "Note: an x86_64 AppImage will not run on aarch64 (and vice versa)."
echo "Optional .deb from the same AppDir: ./apps/spockify-ide/scripts/build-deb.sh"

if [[ "$KEEP_PACKAGE" -eq 0 ]]; then
  echo "Removing intermediate ${PACKAGE_DIR} (pass --keep-package to retain)"
  rm -rf "$PACKAGE_DIR"
fi
