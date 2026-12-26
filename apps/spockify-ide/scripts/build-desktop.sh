#!/usr/bin/env bash
# Unified Spockify IDE desktop packager.
#
# Dispatches to:
#   Linux  → build-appimage.sh (+ optional build-deb.sh)
#   macOS  → package-darwin.sh
#   Windows → package-win32.sh
#
# Artifact names always use spockifyIdeVersion (extension version), never
# code-oss productVersion.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
IDE="${ROOT}/apps/spockify-ide"
PLATFORM=""
ARCH=""
SKIP_GULP=0
SKIP_BOOTSTRAP=0
WITH_DEB=1
EXTRA=()

usage() {
  cat <<'EOF'
Usage: build-desktop.sh --platform linux|darwin|win32 [--arch ...] [options]

  --platform OS     linux | darwin | win32
  --arch ARCH       linux: x64|arm64 (maps to x86_64/aarch64 artifacts)
                    darwin/win32: x64|arm64
  --skip-gulp
  --skip-bootstrap
  --no-deb          Linux only: skip .deb after AppImage
  --keep-package    Forwarded to platform scripts
  --no-spockify-ai  Forwarded to platform scripts
  -h, --help

Examples:
  ./apps/spockify-ide/scripts/build-desktop.sh --platform linux --arch x64
  ./apps/spockify-ide/scripts/build-desktop.sh --platform darwin --arch arm64
  ./apps/spockify-ide/scripts/build-desktop.sh --platform win32 --arch x64
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --platform) PLATFORM="$2"; shift 2 ;;
    --arch) ARCH="$2"; shift 2 ;;
    --skip-gulp) SKIP_GULP=1; EXTRA+=(--skip-gulp); shift ;;
    --skip-bootstrap) SKIP_BOOTSTRAP=1; EXTRA+=(--skip-bootstrap); shift ;;
    --keep-package) EXTRA+=(--keep-package); shift ;;
    --no-spockify-ai) EXTRA+=(--no-spockify-ai); shift ;;
    --no-deb) WITH_DEB=0; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage >&2; exit 1 ;;
  esac
done

if [[ -z "$PLATFORM" ]]; then
  case "$(uname -s)" in
    Linux) PLATFORM=linux ;;
    Darwin) PLATFORM=darwin ;;
    MINGW*|MSYS*|CYGWIN*) PLATFORM=win32 ;;
    *) echo "Could not detect platform; pass --platform" >&2; exit 1 ;;
  esac
fi

if [[ -z "$ARCH" ]]; then
  case "$(uname -m)" in
    x86_64|amd64) ARCH=x64 ;;
    aarch64|arm64) ARCH=arm64 ;;
    *) echo "Could not detect arch; pass --arch" >&2; exit 1 ;;
  esac
fi

case "$PLATFORM" in
  linux)
    # build-appimage.sh uses host arch; refuse mismatch.
    HOST="$(uname -m)"
    case "$ARCH" in
      x64)
        [[ "$HOST" == "x86_64" ]] || { echo "linux/x64 needs x86_64 host (got ${HOST})" >&2; exit 1; }
        ;;
      arm64)
        [[ "$HOST" == "aarch64" || "$HOST" == "arm64" ]] || {
          echo "linux/arm64 needs aarch64 host (got ${HOST})" >&2
          exit 1
        }
        ;;
      *) echo "linux arch must be x64 or arm64" >&2; exit 1 ;;
    esac
    echo "== build-desktop: linux ${ARCH} =="
    # shellcheck disable=SC2086
    "${IDE}/scripts/build-appimage.sh" ${EXTRA[@]+"${EXTRA[@]}"} --keep-package
    if [[ "$WITH_DEB" -eq 1 ]]; then
      "${IDE}/scripts/build-deb.sh"
    fi
    # Drop keep-package tree unless caller asked to keep it.
    if [[ " ${EXTRA[*]-} " != *" --keep-package "* ]]; then
      rm -rf "${IDE}/vendor/VSCode-linux-${ARCH}"
    fi
    ;;
  darwin)
    echo "== build-desktop: darwin ${ARCH} =="
    "${IDE}/scripts/package-darwin.sh" --arch "$ARCH" ${EXTRA[@]+"${EXTRA[@]}"}
    ;;
  win32)
    echo "== build-desktop: win32 ${ARCH} =="
    "${IDE}/scripts/package-win32.sh" --arch "$ARCH" ${EXTRA[@]+"${EXTRA[@]}"}
    ;;
  *)
    echo "Unknown --platform ${PLATFORM}" >&2
    exit 1
    ;;
esac

(cd "${IDE}/build" && sha256sum Spockify-IDE-*.AppImage Spockify-IDE_*.deb > SHA256SUMS)
echo "Artifacts under ${IDE}/build:"
ls -lah "${IDE}/build"/Spockify-IDE-* 2>/dev/null || true
