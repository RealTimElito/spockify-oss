#!/usr/bin/env bash
# Shared helpers for Spockify IDE bash packaging scripts.
# Source from sibling scripts:  # shellcheck source=lib.sh
#   # shellcheck disable=SC1091
#   source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"

# Convert a path so native Windows Node can open/require it.
# Git Bash paths like /d/a/... are not valid for node.exe require/readFileSync.
spockify_node_path() {
  local p="$1"
  if command -v cygpath >/dev/null 2>&1; then
    # Mixed form (D:/...) embeds cleanly in JS strings and argv.
    cygpath -m "$p"
  else
    printf '%s' "$p"
  fi
}

# Read a JSON value via Node without embedding MSYS paths in require().
# Usage: spockify_json_get /path/to/file.json 'j.version'
#        spockify_json_get /path/to/file.json 'j.publisher+"."+j.name'
spockify_json_get() {
  local file="$1"
  local expr="$2"
  local file_n
  file_n="$(spockify_node_path "$file")"
  node -p "const j=JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')); (${expr})" "$file_n"
}

# Drop Electron/code-oss npmrc keys that can leak into nested installs
# (e.g. open-remote-ssh) when the parent shell inherited npm_config_*.
spockify_clear_code_oss_npm_env() {
  unset \
    npm_config_build_from_source \
    npm_config_runtime \
    npm_config_target \
    npm_config_disturl \
    npm_config_ms_build_id \
    npm_config_ms-build-id \
    npm_config_timeout \
    npm_config_legacy_peer_deps \
    || true
}
