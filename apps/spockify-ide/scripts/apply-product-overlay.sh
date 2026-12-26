#!/usr/bin/env bash
# Merge Spockify product overlay into vendor/code-oss/product.json.
# Idempotent: re-running refreshes overlay keys from product.overlay.json.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck disable=SC1091
source "${SCRIPT_DIR}/lib.sh"

ROOT="$(cd "${SCRIPT_DIR}/../../.." && pwd)"
VENDOR="${ROOT}/apps/spockify-ide/vendor/code-oss"
PRODUCT_JSON="${VENDOR}/product.json"
OVERLAY="${ROOT}/apps/spockify-ide/product/product.overlay.json"
BACKUP="${VENDOR}/product.json.upstream.bak"

usage() {
  cat <<'EOF'
Usage: apply-product-overlay.sh [--dry-run]

Merges apps/spockify-ide/product/product.overlay.json into
vendor/code-oss/product.json (nested objects deep-merged; arrays replaced).

Keys starting with _spockify are overlay-only metadata and are not written
into product.json.

Keeps a one-time backup at vendor/code-oss/product.json.upstream.bak.
EOF
}

DRY=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run) DRY=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage >&2; exit 1 ;;
  esac
done

if [[ ! -f "$PRODUCT_JSON" ]]; then
  echo "Missing ${PRODUCT_JSON}. Run fetch-code-oss.sh first." >&2
  exit 1
fi
if [[ ! -f "$OVERLAY" ]]; then
  echo "Missing overlay: ${OVERLAY}" >&2
  exit 1
fi

if [[ ! -f "$BACKUP" ]]; then
  cp -a "$PRODUCT_JSON" "$BACKUP"
  echo "Backed up upstream product.json → ${BACKUP}"
fi

# Prefer backup as merge base so re-runs stay clean.
BASE="$BACKUP"
if [[ ! -f "$BASE" ]]; then
  BASE="$PRODUCT_JSON"
fi

TMP="$(mktemp)"
export SPOCKIFY_OVERLAY_BASE="$(spockify_node_path "$BASE")"
export SPOCKIFY_OVERLAY_FILE="$(spockify_node_path "$OVERLAY")"
export SPOCKIFY_OVERLAY_OUT="$(spockify_node_path "$TMP")"
node --input-type=module <<'EOF'
import fs from 'fs';

const base = JSON.parse(fs.readFileSync(process.env.SPOCKIFY_OVERLAY_BASE, 'utf8'));
const overlay = JSON.parse(fs.readFileSync(process.env.SPOCKIFY_OVERLAY_FILE, 'utf8'));

function deepMerge(a, b) {
  if (Array.isArray(b)) return b.slice();
  if (b && typeof b === 'object') {
    const out = { ...(a && typeof a === 'object' && !Array.isArray(a) ? a : {}) };
    for (const [k, v] of Object.entries(b)) {
      out[k] = deepMerge(out[k], v);
    }
    return out;
  }
  return b;
}

const overlayRest = Object.fromEntries(
  Object.entries(overlay).filter(([k]) => !k.startsWith('_spockify')),
);

const merged = deepMerge(base, overlayRest);
// Preserve upstream integrity checks; packaged mutations refresh their hashes.
// Empty/null updateUrl permanently disables Electron LinuxUpdateService
// (update.mode none alone is not enough if defaults are overridden).
if (!merged.updateUrl) {
  delete merged.updateUrl;
}
fs.writeFileSync(process.env.SPOCKIFY_OVERLAY_OUT, JSON.stringify(merged, null, '\t') + '\n');
console.log('Merged keys:', Object.keys(overlayRest).sort().join(', '));
console.log('nameShort →', merged.nameShort);
console.log('applicationName →', merged.applicationName);
console.log('chat.disableAIFeatures →',
  merged.configurationDefaults?.['chat.disableAIFeatures']);
console.log('chat.agentHost.enabled →',
  merged.configurationDefaults?.['chat.agentHost.enabled']);
console.log('secondarySideBar.defaultVisibility →',
  merged.configurationDefaults?.['workbench.secondarySideBar.defaultVisibility']);
console.log('builtInExtensionsEnabledWithAutoUpdates →',
  JSON.stringify(merged.builtInExtensionsEnabledWithAutoUpdates ?? []));
console.log('checksums →', merged.checksums === undefined ? '(cleared)' : merged.checksums);
console.log('extensionEnabledApiProposals →',
  JSON.stringify(merged.extensionEnabledApiProposals ?? {}, null, 2));
console.log('extensionsGallery.serviceUrl →',
  merged.extensionsGallery?.serviceUrl ?? '(none)');
console.log('quality →', merged.quality ?? '(none)');
console.log('win32ContextMenu.x64.clsid →',
  merged.win32ContextMenu?.x64?.clsid ?? '(missing)');
console.log('win32ContextMenu.arm64.clsid →',
  merged.win32ContextMenu?.arm64?.clsid ?? '(missing)');
// quality=stable|insider enables AppX context-menu packaging which
// dereferences product.win32ContextMenu[arch].clsid (gulpfile.vscode.ts).
if (merged.quality === 'stable' || merged.quality === 'insider') {
  for (const arch of ['x64', 'arm64']) {
    if (!merged.win32ContextMenu?.[arch]?.clsid) {
      console.error(
        `FATAL: quality=${merged.quality} requires win32ContextMenu.${arch}.clsid ` +
          '(see product.overlay.json / PATCHES.md)',
      );
      process.exit(1);
    }
  }
}
EOF

if [[ "$DRY" -eq 1 ]]; then
  echo "Dry-run: would write ${PRODUCT_JSON}"
  rm -f "$TMP"
  exit 0
fi

# Public application metadata must remain readable after mktemp's private mode.
chmod 644 "$TMP"
mv "$TMP" "$PRODUCT_JSON"
echo "Wrote ${PRODUCT_JSON}"
echo "Document in apps/spockify-ide/PATCHES.md if this is a new change."
