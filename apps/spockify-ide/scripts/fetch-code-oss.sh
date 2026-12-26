#!/usr/bin/env bash
# Fetch pinned microsoft/vscode (code-oss) into apps/spockify-ide/vendor/code-oss.
# Default: shallow clone to avoid multi-GB history unless --full is passed.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
DEST="${ROOT}/apps/spockify-ide/vendor/code-oss"
REPO_URL="${SPOCKIFY_CODE_OSS_URL:-https://github.com/microsoft/vscode.git}"
TAG="${SPOCKIFY_CODE_OSS_TAG:-1.129.1}"
DEPTH=1
FULL=0

usage() {
  cat <<'EOF'
Usage: fetch-code-oss.sh [options]

  --tag TAG       VS Code git tag (default: 1.129.1 or SPOCKIFY_CODE_OSS_TAG)
  --dest PATH     Clone destination (default: apps/spockify-ide/vendor/code-oss)
  --url URL       Git remote (default: microsoft/vscode)
  --full          Full history clone (large; for rebase work)
  --depth N       Shallow depth (default: 1; ignored with --full)
  -h, --help      Show this help

Env:
  SPOCKIFY_CODE_OSS_TAG, SPOCKIFY_CODE_OSS_URL

After clone, see apps/spockify-ide/docs/M0_SHELL_SPIKE.md and PATCHES.md.
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --tag) TAG="$2"; shift 2 ;;
    --dest) DEST="$2"; shift 2 ;;
    --url) REPO_URL="$2"; shift 2 ;;
    --full) FULL=1; shift ;;
    --depth) DEPTH="$2"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage >&2; exit 1 ;;
  esac
done

mkdir -p "$(dirname "$DEST")"

if [[ -d "${DEST}/.git" ]]; then
  echo "Existing clone at ${DEST}; fetching tag ${TAG}…"
  git -C "$DEST" fetch --tags --force origin "refs/tags/${TAG}:refs/tags/${TAG}"
  git -C "$DEST" checkout -f "tags/${TAG}"
  echo "Checked out ${TAG} in ${DEST}"
  exit 0
fi

if [[ -e "$DEST" ]] && [[ ! -d "${DEST}/.git" ]]; then
  echo "Refusing to overwrite non-git path: ${DEST}" >&2
  exit 1
fi

echo "Cloning ${REPO_URL} tag ${TAG} → ${DEST}"
echo "(This can take a while and use several GB of disk.)"

if [[ "$FULL" -eq 1 ]]; then
  git clone --branch "$TAG" --single-branch "$REPO_URL" "$DEST"
else
  git clone --depth "$DEPTH" --branch "$TAG" --single-branch "$REPO_URL" "$DEST"
fi

echo "Done. Next:"
echo "  1. Record tag in apps/spockify-ide/PATCHES.md if changed"
echo "  2. Follow apps/spockify-ide/docs/M0_SHELL_SPIKE.md build steps"
echo "  3. Wire Remote SSH per apps/spockify-ide/docs/REMOTE_SSH.md"
