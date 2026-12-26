#!/usr/bin/env bash
# Build vendored open-remote-ssh and link it as a code-oss built-in extension.
# Also applies Spockify REH default settings into the extension package.json.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck disable=SC1091
source "${SCRIPT_DIR}/lib.sh"

ROOT="$(cd "${SCRIPT_DIR}/../../.." && pwd)"
UPSTREAM="${ROOT}/extensions/spockify-remote-ssh/upstream"
VENDOR="${ROOT}/apps/spockify-ide/vendor/code-oss"
LINK_NAME="open-remote-ssh"
LINK_PATH="${VENDOR}/extensions/${LINK_NAME}"
SKIP_BUILD=0
SKIP_LINK=0

usage() {
  cat <<'EOF'
Usage: wire-remote-ssh.sh [options]

  --skip-build   Do not npm-install / webpack the upstream extension
  --skip-link    Do not symlink into vendor/code-oss/extensions/
  -h, --help     Show help

Requires: extensions/spockify-remote-ssh/upstream (vendor-upstream.sh)
          apps/spockify-ide/vendor/code-oss (fetch-code-oss.sh)
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --skip-build) SKIP_BUILD=1; shift ;;
    --skip-link) SKIP_LINK=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage >&2; exit 1 ;;
  esac
done

if [[ ! -f "${UPSTREAM}/package.json" ]]; then
  echo "Missing ${UPSTREAM}. Run extensions/spockify-remote-ssh/scripts/vendor-upstream.sh" >&2
  exit 1
fi
if [[ ! -d "${VENDOR}/extensions" ]]; then
  echo "Missing ${VENDOR}. Run apps/spockify-ide/scripts/fetch-code-oss.sh" >&2
  exit 1
fi

EXT_ID="$(spockify_json_get "${UPSTREAM}/package.json" 'j.publisher+"."+j.name')"
echo "Extension id: ${EXT_ID}"

apply_reh_defaults() {
  # Paths via env so Git Bash / Windows Node never see /d/... embeds.
  export SPOCKIFY_REMOTE_SSH_PKG
  SPOCKIFY_REMOTE_SSH_PKG="$(spockify_node_path "${UPSTREAM}/package.json")"
  node --input-type=module <<'EOF'
import fs from 'fs';
const pkgPath = process.env.SPOCKIFY_REMOTE_SSH_PKG;
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
const props = pkg.contributes?.configuration?.properties;
if (!props) {
  console.error('No contributes.configuration.properties in package.json');
  process.exit(1);
}
// Remote server download endpoints are configured by the operator.
const defaults = {
  'remote.SSH.serverBinaryName': 'spockify-ide-server',
  'remote.SSH.serverDownloadUrlTemplate':
    '',
  'remote.SSH.serverVersion': 'match',
  'remote.SSH.serverValidation': 'strict',
};
for (const [key, value] of Object.entries(defaults)) {
  if (!props[key]) {
    console.warn(`Missing setting key ${key}; skipping`);
    continue;
  }
  props[key].default = value;
}
fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, '\t') + '\n');
console.log('Applied REH defaults to', pkgPath);
EOF
}

# open-remote-ssh depends on git+https jeanp413/{simple-socks,ssh2}. On Linux,
# npm 11's git-dep prepare for jeanp413/ssh2 exits 1 with only the trailing
# "complete log" line (no stderr root cause). Install with --ignore-scripts,
# then build simple-socks dist (required by webpack) separately.
ensure_simple_socks_dist() {
  local socks_dir="$1/node_modules/simple-socks"
  if [[ -f "${socks_dir}/dist/socks5.js" ]]; then
    echo "simple-socks dist present"
    return 0
  fi
  if [[ ! -d "$socks_dir" ]]; then
    echo "simple-socks not installed under node_modules" >&2
    return 1
  fi
  echo "Building simple-socks dist (git prepare skipped via --ignore-scripts)…"
  local tmp
  tmp="$(mktemp -d)"
  if ! git clone https://github.com/jeanp413/simple-socks.git "${tmp}/simple-socks"; then
    rm -rf "$tmp"
    return 1
  fi
  if ! (
    cd "${tmp}/simple-socks"
    git checkout --detach 2ac739301a82d6baff04804ed494436a026acb60
    npm ci --ignore-scripts --no-fund --no-audit
    ./node_modules/.bin/gulp build
  ); then
    rm -rf "$tmp"
    echo "simple-socks clone/build failed" >&2
    return 1
  fi
  if [[ ! -f "${tmp}/simple-socks/dist/socks5.js" ]]; then
    rm -rf "$tmp"
    echo "simple-socks gulp build did not produce dist/socks5.js" >&2
    return 1
  fi
  mkdir -p "${socks_dir}/dist"
  cp -a "${tmp}/simple-socks/dist/." "${socks_dir}/dist/"
  rm -rf "$tmp"
  echo "Installed simple-socks dist → ${socks_dir}/dist"
}

dump_npm_failure_log() {
  local latest
  latest="$(ls -t "${HOME}/.npm/_logs"/*-debug-*.log 2>/dev/null | head -n 1 || true)"
  if [[ -n "$latest" && -f "$latest" ]]; then
    echo "---- npm debug log (tail): ${latest} ----" >&2
    tail -n 80 "$latest" >&2 || true
    echo "---- end npm debug log ----" >&2
  else
    echo "(no npm debug log found under ~/.npm/_logs)" >&2
  fi
}

if [[ "$SKIP_BUILD" -eq 0 ]]; then
  echo "Building open-remote-ssh in ${UPSTREAM}…"
  export HUSKY=0
  export npm_config_ignore_scripts=false
  spockify_clear_code_oss_npm_env
  (
    cd "$UPSTREAM"
    # Lifecycle scripts for jeanp413/ssh2 git installs fail silently on Linux
    # npm 11 (exit 1, no message). Skip scripts; rebuild socks dist below.
    if ! npm ci --ignore-scripts --no-fund --no-audit; then
      echo "npm install --ignore-scripts failed for open-remote-ssh" >&2
      dump_npm_failure_log
      exit 1
    fi
    ensure_simple_socks_dist "$PWD"
    # Best-effort optional native bits (ssh2 crypto / cpu-features). Failure is OK.
    if [[ -f node_modules/ssh2/install.js ]]; then
      (cd node_modules/ssh2 && node install.js) || \
        echo "WARN: ssh2 install.js failed (optional native crypto); continuing" >&2
    fi
    if [[ ! -x node_modules/.bin/webpack || ! -x node_modules/.bin/tsc ]]; then
      echo "npm install did not produce webpack/tsc; aborting" >&2
      exit 1
    fi
    if [[ ! -f node_modules/simple-socks/dist/socks5.js ]]; then
      echo "simple-socks dist missing after ensure_simple_socks_dist" >&2
      exit 1
    fi
    if [[ ! -f vscode.d.ts ]]; then
      cp "${VENDOR}/src/vscode-dts/"*.d.ts .
    fi
    ./node_modules/.bin/rimraf lib out *.vsix || rm -rf lib out
    # An empty template otherwise silently selects incompatible VSCodium binaries.
    python3 - <<'PYREMOTE'
from pathlib import Path
p=Path('src/serverSetup.ts')
s=p.read_text()
needle='    const serverDownloadUrlTemplateFinal = serverDownloadUrlTemplate || vscodeServerConfig.serverDownloadUrlTemplate || DEFAULT_DOWNLOAD_URL_TEMPLATE;'
assert s.count(needle)==1, 'Upstream Remote SSH source changed'
s=s.replace(needle, "    if (!serverDownloadUrlTemplate && !vscodeServerConfig.serverDownloadUrlTemplate) {\n        throw new Error('Spockify Remote SSH requires an operator-configured matching Code OSS server download URL (remote.SSH.serverDownloadUrlTemplate). No public server bundle is supplied in this release.');\n    }\n"+needle)
p.write_text(s)
notices=Path('THIRD_PARTY_NOTICES');notices.mkdir(exist_ok=True)
for source in Path('node_modules').rglob('*'):
    if source.is_file() and source.name.lower().startswith(('license','notice','copying','copyright')):
        dest=notices/source.relative_to('node_modules');dest.parent.mkdir(parents=True,exist_ok=True);dest.write_bytes(source.read_bytes())
(notices/'README.txt').write_text('Preserved notices from the locked Remote SSH dependency installation, including build tools. Presence here does not imply every listed package is bundled at runtime.\n')
PYREMOTE
    ./node_modules/.bin/tsc -b
    ./node_modules/.bin/webpack --mode production
  )
  if [[ ! -f "${UPSTREAM}/lib/extension.js" ]]; then
    echo "Build did not produce lib/extension.js" >&2
    exit 1
  fi
  echo "Built ${UPSTREAM}/lib/extension.js"
fi

apply_reh_defaults

if [[ "$SKIP_LINK" -eq 0 ]]; then
  if [[ -e "$LINK_PATH" || -L "$LINK_PATH" ]]; then
    rm -rf "$LINK_PATH"
  fi
  # Prefer a symlink. On Git Bash / MSYS, ln -s often creates a junction or
  # directory copy (not -L); that is fine. If ln fails entirely, cp -a.
  if ln -s "$UPSTREAM" "$LINK_PATH" 2>/dev/null && [[ -f "${LINK_PATH}/package.json" ]]; then
    if [[ -L "$LINK_PATH" ]]; then
      echo "Linked ${LINK_PATH} → ${UPSTREAM}"
    else
      echo "Placed ${LINK_PATH} from ${UPSTREAM} (junction or copy; not a POSIX symlink)"
    fi
  else
    rm -rf "$LINK_PATH"
    cp -a "$UPSTREAM" "$LINK_PATH"
    echo "Copied ${UPSTREAM} → ${LINK_PATH} (symlink unavailable)"
  fi
  # Sanity: built-in scanner path resolves package.json
  test -f "${LINK_PATH}/package.json"
  test -f "${LINK_PATH}/lib/extension.js"
fi

echo
echo "Next:"
echo "  1. ./apps/spockify-ide/scripts/apply-product-overlay.sh"
echo "  2. Build/launch code-oss (see apps/spockify-ide/README.md)"
echo "  3. Smoke Remote SSH per apps/spockify-ide/docs/REMOTE_SSH.md"
echo "Proposed APIs must include ${EXT_ID} via product.overlay.json."
