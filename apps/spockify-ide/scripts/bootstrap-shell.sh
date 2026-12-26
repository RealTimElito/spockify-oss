#!/usr/bin/env bash
# One-shot WS-A shell bootstrap after fetch-code-oss + vendor-upstream.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
export HUSKY=0

TAG_NODE_REQUIRED="24.18.0"
NODE_VER="$(node -v 2>/dev/null || true)"
if [[ "$NODE_VER" != "v${TAG_NODE_REQUIRED}"* ]]; then
  cat >&2 <<EOF
code-oss@1.129.1 expects Node ${TAG_NODE_REQUIRED} (see vendor/code-oss/.nvmrc).
Current: ${NODE_VER:-none}

Install (example):
  curl -fsSL https://nodejs.org/dist/v${TAG_NODE_REQUIRED}/node-v${TAG_NODE_REQUIRED}-linux-x64.tar.xz \\
    | tar -xJ -C "\$HOME/.local"
  export PATH="\$HOME/.local/node-v${TAG_NODE_REQUIRED}-linux-x64/bin:\$PATH"
EOF
  exit 1
fi

echo "== apply product overlay =="
"${ROOT}/apps/spockify-ide/scripts/apply-product-overlay.sh"

echo "== patch Copilot ripgrep shim (skip if SDK absent) =="
node "${ROOT}/apps/spockify-ide/scripts/patches/skip-copilot-ripgrep-shim.mjs"

echo "== wire open-remote-ssh =="
"${ROOT}/apps/spockify-ide/scripts/wire-remote-ssh.sh"

echo "== system libs for native modules (best-effort) =="
if pkg-config --exists xkbfile; then
  echo "xkbfile: ok"
else
  echo "Missing libxkbfile-dev — native-keymap will fail. Install:"
  echo "  sudo apt-get install -y libxkbfile-dev libsecret-1-dev"
fi

echo
echo "Next (long):"
echo "  cd apps/spockify-ide/vendor/code-oss"
echo "  npm ci"
echo "  npm run watch          # terminal 1"
echo "  ./scripts/code.sh      # terminal 2 — launches Spockify IDE (applicationName)"
echo
echo "SSH precheck (no Electron required):"
echo "  ./apps/spockify-ide/scripts/ssh-smoke-precheck.sh user@your-host"
