#!/usr/bin/env bash
# Copy pruned built-in extensions into a packaged VSCode-linux-* tree.
# Used after gulp so open-remote-ssh is not vsce-packaged via the symlink
# (that would pull ~5k node_modules files).
#
# Also: strip Microsoft / GitHub Copilot built-in, inject Spockify AI,
# and re-apply product overlay into the package product.json.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck disable=SC1091
source "${SCRIPT_DIR}/lib.sh"

ROOT="$(cd "${SCRIPT_DIR}/../../.." && pwd)"
REMOTE_SSH_SRC="${ROOT}/extensions/spockify-remote-ssh/upstream"
SPOCKIFY_SRC="${ROOT}/extensions/spockify"
CLIENT_SRC="${ROOT}/packages/spockify-ide-client"
OVERLAY="${ROOT}/apps/spockify-ide/product/product.overlay.json"
PACKAGE_ROOT=""
WITH_SPOCKIFY_AI=1
STRIP_COPILOT=1

usage() {
  cat <<'EOF'
Usage: inject-bundled-extensions.sh --package-root <VSCode-linux-*> [options]

  --package-root DIR     Path to gulp output (.../VSCode-linux-x64)
  --with-spockify-ai     Inject extensions/spockify (default: on)
  --no-spockify-ai       Skip Spockify AI inject
  --keep-copilot         Do not remove resources/app/extensions/copilot
  -h, --help             Show help
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --package-root) PACKAGE_ROOT="$2"; shift 2 ;;
    --with-spockify-ai) WITH_SPOCKIFY_AI=1; shift ;;
    --no-spockify-ai) WITH_SPOCKIFY_AI=0; shift ;;
    --keep-copilot) STRIP_COPILOT=0; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage >&2; exit 1 ;;
  esac
done

if [[ -z "$PACKAGE_ROOT" || ! -d "$PACKAGE_ROOT" ]]; then
  echo "Missing or invalid --package-root" >&2
  usage >&2
  exit 1
fi

# Linux/win32: PACKAGE_ROOT/resources/app
# Darwin gulp output: PACKAGE_ROOT/*.app/Contents/Resources/app (or Contents passed in)
if [[ ! -d "${PACKAGE_ROOT}/resources/app/extensions" ]]; then
  APP_BUNDLE="$(find "$PACKAGE_ROOT" -maxdepth 1 -name '*.app' -type d | head -n 1 || true)"
  if [[ -n "$APP_BUNDLE" && -d "${APP_BUNDLE}/Contents/Resources/app/extensions" ]]; then
    PACKAGE_ROOT="${APP_BUNDLE}/Contents"
  fi
fi

EXT_DIR="${PACKAGE_ROOT}/resources/app/extensions"
PRODUCT_JSON="${PACKAGE_ROOT}/resources/app/product.json"
if [[ ! -d "$EXT_DIR" ]]; then
  echo "No extensions dir at ${EXT_DIR}" >&2
  exit 1
fi

apply_product_overlay_to_package() {
  if [[ ! -f "$PRODUCT_JSON" ]]; then
    echo "No product.json at ${PRODUCT_JSON}; skip overlay" >&2
    return 0
  fi
  if [[ ! -f "$OVERLAY" ]]; then
    echo "Missing overlay ${OVERLAY}" >&2
    return 1
  fi
  local tmp
  tmp="$(mktemp)"
  export SPOCKIFY_INJECT_PRODUCT_JSON="$(spockify_node_path "$PRODUCT_JSON")"
  export SPOCKIFY_INJECT_OVERLAY="$(spockify_node_path "$OVERLAY")"
  export SPOCKIFY_INJECT_EXT_PKG="$(spockify_node_path "${SPOCKIFY_SRC}/package.json")"
  export SPOCKIFY_INJECT_TMP="$(spockify_node_path "$tmp")"
  node --input-type=module <<'EOF'
import fs from 'fs';

const base = JSON.parse(fs.readFileSync(process.env.SPOCKIFY_INJECT_PRODUCT_JSON, 'utf8'));
const overlay = JSON.parse(fs.readFileSync(process.env.SPOCKIFY_INJECT_OVERLAY, 'utf8'));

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
// Keep packaging axis in sync with the Spockify extension version we inject.
try {
  const extPkg = JSON.parse(fs.readFileSync(process.env.SPOCKIFY_INJECT_EXT_PKG, 'utf8'));
  if (extPkg.version) {
    merged.spockifyIdeVersion = String(extPkg.version);
  }
} catch (_) { /* optional */ }
// A public distribution can update bundled extensions without changing Code OSS.
// Its scanner keys cached manifests by product date, upstream version and commit.
// Use the pinned public source date so the first upgraded launch rescans bundles.
if (process.env.SPOCKIFY_PUBLIC_VSIX) {
  const date = process.env.SPOCKIFY_PUBLIC_BUILD_DATE;
  if (!date || !Number.isFinite(Date.parse(date))) {
    throw new Error('Public packaging requires a valid source commit build date');
  }
  merged.spockifyUpstreamBuildDate ??= merged.date;
  merged.date = new Date(date).toISOString();
}
// Inject patches compiled workbench/sessions/main JS, so upstream product
// Refresh checksums after all package patches so integrity checks remain active.
// Preserve integrity metadata and refresh it after applying the patches.
// Empty/null updateUrl permanently disables Electron LinuxUpdateService.
if (!merged.updateUrl) {
  delete merged.updateUrl;
}
fs.writeFileSync(process.env.SPOCKIFY_INJECT_TMP, JSON.stringify(merged, null, '\t') + '\n');
const defaults = merged.configurationDefaults ?? {};
const dca = merged.defaultChatAgent ?? {};
console.log('Package product.json: chat.disableAIFeatures=',
  defaults['chat.disableAIFeatures']);
console.log('Package product.json: chat.agentHost.enabled=',
  defaults['chat.agentHost.enabled']);
console.log('Package product.json: quality=', merged.quality);
console.log('Package product.json: secondarySideBar.defaultVisibility=',
  defaults['workbench.secondarySideBar.defaultVisibility']);
console.log('Package product.json: builtInExtensionsEnabledWithAutoUpdates=',
  JSON.stringify(merged.builtInExtensionsEnabledWithAutoUpdates ?? []));
console.log('Package product.json: defaultChatAgent.documentationUrl=',
  JSON.stringify(dca.documentationUrl ?? null));
console.log('Package product.json: defaultChatAgent.walkthroughCommand=',
  JSON.stringify(dca.walkthroughCommand ?? null));
console.log('Package product.json: defaultChatAgent.generateCommitMessageCommand=',
  JSON.stringify(dca.generateCommitMessageCommand ?? null));
console.log('Package product.json: spockifyIdeVersion=',
  JSON.stringify(merged.spockifyIdeVersion ?? null));
console.log('Package product.json: checksums=',
  merged.checksums === undefined ? '(cleared)' : JSON.stringify(merged.checksums));
console.log('Package product.json: extensionsGallery.serviceUrl=',
  merged.extensionsGallery?.serviceUrl ?? '(none)');
if (defaults['chat.disableAIFeatures'] !== true) {
  console.error('FATAL: chat.disableAIFeatures must be true in package product.json');
  process.exit(1);
}
if (defaults['chat.agentHost.enabled'] !== false) {
  console.error('FATAL: chat.agentHost.enabled must be false in package product.json');
  process.exit(1);
}
if (dca.documentationUrl || dca.walkthroughCommand || dca.entitlementUrl) {
  console.error('FATAL: defaultChatAgent marketing URLs/commands must be cleared');
  process.exit(1);
}
if (dca.generateCommitMessageCommand !== 'spockify.git.generateCommitMessage') {
  console.error('FATAL: generateCommitMessageCommand must be spockify.git.generateCommitMessage');
  process.exit(1);
}

if (merged.updateUrl) {
  console.error('FATAL: product.json must not set updateUrl (Electron update 404)');
  process.exit(1);
}
EOF
  # This is public application metadata, not a per-user configuration secret.
  chmod 644 "$tmp"
  mv "$tmp" "$PRODUCT_JSON"
  echo "Applied product overlay → ${PRODUCT_JSON}"
}

# Hard-disable Agent Host + scrub Copilot marketing in already-compiled package JS.
# Needed because --skip-gulp reuses vendor/VSCode-linux-* without recompiling source patches.
patch_spockify_kill_agent_host() {
  local app_out="${PACKAGE_ROOT}/resources/app/out"
  if [[ ! -d "$app_out" ]]; then
    echo "No out/ at ${app_out}; skip Agent Host JS patches" >&2
    return 0
  fi
  export SPOCKIFY_INJECT_APP_OUT="$(spockify_node_path "$app_out")"
  node --input-type=module <<'EOF'
import fs from 'fs';
import path from 'path';

const appOut = process.env.SPOCKIFY_INJECT_APP_OUT;
const files = [
  'main.js',
  'vs/workbench/workbench.desktop.main.js',
  'vs/sessions/sessions.desktop.main.js',
  'nls.messages.js',
  'nls.messages.json',
];

function patchMain(src) {
  let out = src;
  let hits = 0;

  // 1) Do not subscribe to onRequestConnection → never _start()
  const connNeedle = 'if (this._starter.onRequestConnection) {\n          this._register(Event.once(this._starter.onRequestConnection)(() => this._ensureStarted()));\n        }';
  if (out.includes(connNeedle)) {
    out = out.replace(
      connNeedle,
      'this._logService.info("AgentHostProcessManager: disabled for Spockify IDE (never starts)");',
    );
    hits++;
  }

  // 2) Belt: if _start still runs, abort before spawning / logging "started"
  const startedNeedle = 'this._logService.info("AgentHostProcessManager: agent host started");';
  if (out.includes(startedNeedle)) {
    out = out.replaceAll(
      startedNeedle,
      'this._logService.info("AgentHostProcessManager: agent host start blocked (Spockify)"); return;',
    );
    hits++;
  }

  // 3) Registry default for chat.agentHost.enabled → false
  const defNeedle = 'default: !isWeb && product_default.quality !== "stable"';
  if (out.includes(defNeedle)) {
    out = out.replaceAll(defNeedle, 'default: false /* Spockify */');
    hits++;
  }

  // 4) Skip constructing AgentHostProcessManager in CodeApplication
  const mgrNeedle = 'this._register(new AgentHostProcessManager(agentHostStarter, this.logService, this.loggerService));';
  if (out.includes(mgrNeedle)) {
    out = out.replace(
      mgrNeedle,
      'this.logService.info("Spockify IDE: Agent Host process manager not registered");',
    );
    hits++;
  }

  return { out, hits };
}

function patchWorkbench(src) {
  let out = src;
  let hits = 0;

  const enableNeedle = 'this.enabled = !isWeb && (configurationService.getValue(agentHostEnabledSettingId2) ?? false);';
  if (out.includes(enableNeedle)) {
    out = out.replace(enableNeedle, 'this.enabled = false; /* Spockify: hard-disable Agent Host */');
    hits++;
  }
  // sessions bundle may use agentHostEnabledSettingId (no "2")
  const enableNeedle2 = 'this.enabled = !isWeb && (configurationService.getValue(agentHostEnabledSettingId) ?? false);';
  if (out.includes(enableNeedle2)) {
    out = out.replaceAll(enableNeedle2, 'this.enabled = false; /* Spockify: hard-disable Agent Host */');
    hits++;
  }

  const hideNeedle = 'if (this._forceHidden || this.configurationService.getValue(ChatEntitlementContext.CHAT_DISABLED_CONFIGURATION_KEY) === true) {\n      return {\n        ...state,\n        hidden: true\n      };\n    }\n    return state;';
  if (out.includes(hideNeedle)) {
    out = out.replace(
      hideNeedle,
      'return { ...state, hidden: true }; /* Spockify: always hide stock Copilot chrome */',
    );
    hits++;
  }

  // SCM spark: skip Copilot chat setup when generateCommitMessageCommand is wired.
  const scmSetupNeedle =
    'const result = await commandService.executeCommand(CHAT_SETUP_SUPPORT_ANONYMOUS_ACTION_ID);\n    if (!result) {\n      return;\n    }\n    const command4 = product_default.defaultChatAgent?.generateCommitMessageCommand;\n    if (!command4) {\n      return;\n    }\n    await commandService.executeCommand(command4, ...args2);';
  const scmSetupReplacement =
    'const command4 = product_default.defaultChatAgent?.generateCommitMessageCommand;\n    if (command4) {\n      await commandService.executeCommand(command4, ...args2);\n      return;\n    }\n    const result = await commandService.executeCommand(CHAT_SETUP_SUPPORT_ANONYMOUS_ACTION_ID);\n    if (!result) {\n      return;\n    }';
  if (out.includes(scmSetupNeedle)) {
    out = out.replace(scmSetupNeedle, scmSetupReplacement);
    hits++;
  }

  // Fill SCM commit message input without vscode.git (Remote SSH ui-kind).
  // Idempotent: skip if already injected.
  if (!out.includes('spockify.scm.setInputBoxValue')) {
    const scmSetInputNeedle =
      'repository?.input.setValue("", true);\n  }\n});\nvar viewNextCommitCommand = {';
    const scmSetInputReplacement =
      'repository?.input.setValue("", true);\n  }\n});\n/* Spockify: fill SCM input without vscode.git (never auto-commit) */\nCommandsRegistry.registerCommand("spockify.scm.setInputBoxValue", async (accessor, message, rootUriArg) => {\n  if (typeof message !== "string") {\n    return false;\n  }\n  const scmService = accessor.get(ISCMService);\n  const scmViewService = accessor.get(ISCMViewService);\n  let repository;\n  const rootStr = rootUriArg && (typeof rootUriArg === "string" ? rootUriArg : rootUriArg.toString?.());\n  if (rootStr) {\n    for (const r of scmService.repositories) {\n      const ru = r.provider.rootUri;\n      if (ru && (ru.toString() === rootStr || (rootUriArg.fsPath && ru.fsPath === rootUriArg.fsPath))) {\n        repository = r;\n        break;\n      }\n    }\n  }\n  if (!repository) {\n    repository = scmViewService.activeRepository.get()?.repository;\n  }\n  if (!repository) {\n    for (const r of scmService.repositories) {\n      repository = r;\n      break;\n    }\n  }\n  if (!repository) {\n    return false;\n  }\n  repository.input.setValue(message, false);\n  return true;\n});\nvar viewNextCommitCommand = {';
    if (out.includes(scmSetInputNeedle)) {
      out = out.replace(scmSetInputNeedle, scmSetInputReplacement);
      hits++;
    }
  }

  return { out, hits };
}

function scrubPropaganda(src) {
  const replacements = [
    ['Build with Agent', 'Chat'],
    ['Sign in to use GitHub Copilot', ''],
    ['Sign in to use GitHub Copilot...', ''],
    ['Use AI features with Copilot for free', ''],
    ['Generate Agent Instructions', ''],
    ['Try GitHub Copilot for free, no sign-in required!', ''],
    ['Upgrade to GitHub Copilot Pro', ''],
    ['Upgrade to GitHub Copilot Pro+', ''],
    ['Sign in to use GitHub Copilot AI features.', ''],
  ];
  let out = src;
  let hits = 0;
  for (const [from, to] of replacements) {
    if (out.includes(from)) {
      out = out.replaceAll(from, to);
      hits++;
    }
  }
  return { out, hits };
}

let totalHits = 0;
for (const rel of files) {
  const full = path.join(appOut, rel);
  if (!fs.existsSync(full)) {
    console.log('skip missing', rel);
    continue;
  }
  const before = fs.readFileSync(full, 'utf8');
  let after = before;
  let hits = 0;
  if (rel === 'main.js') {
    const r = patchMain(after);
    after = r.out; hits += r.hits;
  }
  if (rel.includes('workbench.desktop.main.js') || rel.includes('sessions.desktop.main.js')) {
    const r = patchWorkbench(after);
    after = r.out; hits += r.hits;
    const s = scrubPropaganda(after);
    after = s.out; hits += s.hits;
  }
  if (rel.startsWith('nls.messages')) {
    const s = scrubPropaganda(after);
    after = s.out; hits += s.hits;
  }
  if (after !== before) {
    fs.writeFileSync(full, after);
    console.log('Patched', rel, '(' + hits + ' rules)');
  } else {
    console.log('No changes for', rel, '(already patched or pattern mismatch)');
  }
  totalHits += hits;
}

// Verify kill switches present
const main = fs.readFileSync(path.join(appOut, 'main.js'), 'utf8');
if (main.includes('AgentHostProcessManager: agent host started') &&
    !main.includes('agent host start blocked (Spockify)') &&
    !main.includes('disabled for Spockify IDE (never starts)')) {
  console.error('FATAL: main.js still has unblocked AgentHostProcessManager start log');
  process.exit(1);
}
if (main.includes('this._register(new AgentHostProcessManager(')) {
  console.error('FATAL: main.js still constructs AgentHostProcessManager');
  process.exit(1);
}
const wbPath = path.join(appOut, 'vs/workbench/workbench.desktop.main.js');
if (fs.existsSync(wbPath)) {
  const wb = fs.readFileSync(wbPath, 'utf8');
  if (wb.includes('this.enabled = !isWeb && (configurationService.getValue(agentHostEnabledSettingId2)')) {
    console.error('FATAL: workbench still enables Agent Host from settings');
    process.exit(1);
  }
}
console.log('Agent Host kill + propaganda scrub OK (', totalHits, 'rule hits)');
EOF
}

# Floating Ctrl+K overlay host inside the integrated terminal pane (Cursor-like).
# Registers workbench commands the Spockify extension drives.
patch_spockify_terminal_overlay() {
  local wb="${PACKAGE_ROOT}/resources/app/out/vs/workbench/workbench.desktop.main.js"
  local bootstrap="${ROOT}/apps/spockify-ide/scripts/patches/terminal-overlay-bootstrap.js"
  if [[ ! -f "$wb" ]]; then
    echo "No workbench at ${wb}; skip terminal overlay patch" >&2
    return 0
  fi
  if [[ ! -f "$bootstrap" ]]; then
    echo "Missing ${bootstrap}" >&2
    return 1
  fi
  export SPOCKIFY_INJECT_WB="$(spockify_node_path "$wb")"
  export SPOCKIFY_INJECT_BOOT="$(spockify_node_path "$bootstrap")"
  node --input-type=module <<'EOF'
import fs from 'fs';

const wbPath = process.env.SPOCKIFY_INJECT_WB;
const bootPath = process.env.SPOCKIFY_INJECT_BOOT;
const markerStart = '/* SPOCKIFY_TERMINAL_OVERLAY';
const markerEnd = 'spockify.terminalOverlay.post';
let src = fs.readFileSync(wbPath, 'utf8');
const boot = fs.readFileSync(bootPath, 'utf8').trim();

const start = src.indexOf(markerStart);
if (start >= 0) {
  // Replace prior inject: from marker through the IIFE that registers post.
  const postIdx = src.indexOf(markerEnd, start);
  if (postIdx < 0) {
    console.error('FATAL: terminal overlay marker found but post command missing');
    process.exit(1);
  }
  const end = src.indexOf('})();', postIdx);
  if (end < 0) {
    console.error('FATAL: terminal overlay IIFE end not found');
    process.exit(1);
  }
  const replaceEnd = end + '})();'.length;
  src = src.slice(0, start) + boot + src.slice(replaceEnd);
  fs.writeFileSync(wbPath, src);
  console.log('Replaced terminal overlay host →', wbPath);
  process.exit(0);
}

const needle = 'CommandsRegistry.registerCommand("noop", () => {\n});';
const idx = src.indexOf(needle);
if (idx < 0) {
  console.error('FATAL: noop command anchor not found for terminal overlay inject');
  process.exit(1);
}
const injection = needle + '\n' + boot + '\n';
src = src.slice(0, idx) + injection + src.slice(idx + needle.length);
fs.writeFileSync(wbPath, src);
console.log('Patched terminal overlay host →', wbPath);
EOF
}

# Floating Ctrl+K overlay over the active text editor (same host-DOM pattern).
patch_spockify_editor_overlay() {
  local wb="${PACKAGE_ROOT}/resources/app/out/vs/workbench/workbench.desktop.main.js"
  local bootstrap="${ROOT}/apps/spockify-ide/scripts/patches/editor-overlay-bootstrap.js"
  if [[ ! -f "$wb" ]]; then
    echo "No workbench at ${wb}; skip editor overlay patch" >&2
    return 0
  fi
  if [[ ! -f "$bootstrap" ]]; then
    echo "Missing ${bootstrap}" >&2
    return 1
  fi
  export SPOCKIFY_INJECT_WB="$(spockify_node_path "$wb")"
  export SPOCKIFY_INJECT_BOOT="$(spockify_node_path "$bootstrap")"
  node --input-type=module <<'EOF'
import fs from 'fs';

const wbPath = process.env.SPOCKIFY_INJECT_WB;
const bootPath = process.env.SPOCKIFY_INJECT_BOOT;
const markerStart = '/* SPOCKIFY_EDITOR_OVERLAY';
const markerEnd = 'spockify.editorOverlay.post';
let src = fs.readFileSync(wbPath, 'utf8');
const boot = fs.readFileSync(bootPath, 'utf8').trim();

const start = src.indexOf(markerStart);
if (start >= 0) {
  const postIdx = src.indexOf(markerEnd, start);
  if (postIdx < 0) {
    console.error('FATAL: editor overlay marker found but post command missing');
    process.exit(1);
  }
  const end = src.indexOf('})();', postIdx);
  if (end < 0) {
    console.error('FATAL: editor overlay IIFE end not found');
    process.exit(1);
  }
  const replaceEnd = end + '})();'.length;
  src = src.slice(0, start) + boot + src.slice(replaceEnd);
  fs.writeFileSync(wbPath, src);
  console.log('Replaced editor overlay host →', wbPath);
  process.exit(0);
}

// Prefer injecting right after the terminal overlay block when present.
const termMarker = '/* SPOCKIFY_TERMINAL_OVERLAY';
const termPost = 'spockify.terminalOverlay.post';
const termStart = src.indexOf(termMarker);
if (termStart >= 0) {
  const postIdx = src.indexOf(termPost, termStart);
  const end = postIdx >= 0 ? src.indexOf('})();', postIdx) : -1;
  if (end >= 0) {
    const insertAt = end + '})();'.length;
    src = src.slice(0, insertAt) + '\n' + boot + '\n' + src.slice(insertAt);
    fs.writeFileSync(wbPath, src);
    console.log('Patched editor overlay host (after terminal) →', wbPath);
    process.exit(0);
  }
}

const needle = 'CommandsRegistry.registerCommand("noop", () => {\n});';
const idx = src.indexOf(needle);
if (idx < 0) {
  console.error('FATAL: noop command anchor not found for editor overlay inject');
  process.exit(1);
}
const injection = needle + '\n' + boot + '\n';
src = src.slice(0, idx) + injection + src.slice(idx + needle.length);
fs.writeFileSync(wbPath, src);
console.log('Patched editor overlay host →', wbPath);
EOF
}

strip_copilot() {
  local dest="${EXT_DIR}/copilot"
  if [[ -e "$dest" ]]; then
    local size
    size="$(du -sh "$dest" 2>/dev/null | awk '{print $1}')"
    rm -rf "$dest"
    echo "Removed bundled Copilot extension (${size}) → ${dest}"
  else
    echo "No Copilot extension at ${dest} (ok)"
  fi
  # Drop any leftover GitHub Copilot chat dirs if present under other names.
  for name in copilot-chat github.copilot github.copilot-chat; do
    if [[ -e "${EXT_DIR}/${name}" ]]; then
      rm -rf "${EXT_DIR}/${name}"
      echo "Removed ${EXT_DIR}/${name}"
    fi
  done

  # Agent Host ships @github/copilot-* under node_modules.asar.unpacked (~120MiB).
  # Remove so the process cannot start even if a setting flip re-enables Agent Host.
  local unpacked="${PACKAGE_ROOT}/resources/app/node_modules.asar.unpacked/@github"
  if [[ -d "$unpacked" ]]; then
    shopt -s nullglob
    local hit=0
    for d in "${unpacked}"/copilot*; do
      local size
      size="$(du -sh "$d" 2>/dev/null | awk '{print $1}')"
      rm -rf "$d"
      echo "Removed Agent Host Copilot binary (${size}) → ${d}"
      hit=1
    done
    shopt -u nullglob
    if [[ "$hit" -eq 0 ]]; then
      echo "No @github/copilot* under node_modules.asar.unpacked (ok)"
    fi
  fi
}

verify_spockify_ai_slots() {
  local spockify_pkg="${EXT_DIR}/spockify/package.json"
  if [[ ! -f "$spockify_pkg" ]]; then
    echo "WARN: spockify package.json missing at ${spockify_pkg}" >&2
    return 0
  fi
  export SPOCKIFY_INJECT_SPOCKIFY_PKG="$(spockify_node_path "$spockify_pkg")"
  node --input-type=module <<'EOF'
import fs from 'fs';
const pkg = JSON.parse(fs.readFileSync(process.env.SPOCKIFY_INJECT_SPOCKIFY_PKG, 'utf8'));
const secondary = pkg.contributes?.viewsContainers?.secondarySidebar ?? [];
const activity = pkg.contributes?.viewsContainers?.activitybar ?? [];
const allViews = Object.values(pkg.contributes?.views ?? {}).flat();
const ids = allViews.map((v) => v.id);
const secondaryIds = secondary.map((c) => c.id);
if (!secondaryIds.includes('spockify')) {
  console.error('FATAL: Spockify must contribute viewsContainers.secondarySidebar (stock Chat slot)');
  process.exit(1);
}
if (activity.some((c) => c.id === 'spockify')) {
  console.error('FATAL: Spockify must not use a separate activitybar container');
  process.exit(1);
}
// Chat stays in the secondary sidebar; Agents is a standalone OS window
// (not a sidebar tree). Terminal Agent keeps its own container.
if (!ids.includes('spockify.chatView')) {
  console.error('FATAL: Spockify Chat view missing:', ids);
  process.exit(1);
}
if (!ids.includes('spockify.terminalSessions')) {
  console.error('FATAL: Spockify Terminal Sessions view missing:', ids);
  process.exit(1);
}
if (ids.includes('spockify.agents') || ids.includes('spockify.composerPanel')) {
  console.error(
    'FATAL: Composer/Agents sidebar views must stay removed (Agents is a standalone window):',
    ids,
  );
  process.exit(1);
}
console.log(
  'Spockify AI slots: secondarySidebar',
  secondaryIds.join(','),
  '+',
  ids.join(', '),
);
EOF
}

inject_remote_ssh() {
  if [[ ! -f "${REMOTE_SSH_SRC}/lib/extension.js" ]]; then
    echo "open-remote-ssh not built. Run: ./apps/spockify-ide/scripts/wire-remote-ssh.sh" >&2
    exit 1
  fi
  local dest="${EXT_DIR}/open-remote-ssh"
  rm -rf "$dest"
  mkdir -p "${dest}/lib" "${dest}/resources" "${dest}/src/scripts"
  cp -a "${REMOTE_SSH_SRC}/package.json" "${dest}/"
  cp -a "${REMOTE_SSH_SRC}/lib/." "${dest}/lib/"
  cp -a "${REMOTE_SSH_SRC}/THIRD_PARTY_NOTICES" "${dest}/"
  [[ -f "${REMOTE_SSH_SRC}/LICENSE.txt" ]] && cp -a "${REMOTE_SSH_SRC}/LICENSE.txt" "${dest}/"
  [[ -f "${REMOTE_SSH_SRC}/README.md" ]] && cp -a "${REMOTE_SSH_SRC}/README.md" "${dest}/"
  [[ -f "${REMOTE_SSH_SRC}/resources/icon.png" ]] && cp -a "${REMOTE_SSH_SRC}/resources/icon.png" "${dest}/resources/"
  if [[ -d "${REMOTE_SSH_SRC}/src/scripts" ]]; then
    cp -a "${REMOTE_SSH_SRC}/src/scripts/." "${dest}/src/scripts/"
  fi
  echo "Injected open-remote-ssh -> ${dest}"
}

inject_spockify_ai() {
  : "${SPOCKIFY_PUBLIC_VSIX:?Supply the exact public candidate VSIX}"
  python3 - "$SPOCKIFY_PUBLIC_VSIX" "${EXT_DIR}/spockify" <<'PYCODE'
import pathlib, shutil, sys, zipfile
source, target = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2])
if target.exists(): shutil.rmtree(target)
with zipfile.ZipFile(source) as archive:
    for name in archive.namelist():
        if not name.startswith('extension/') or name.endswith('/'): continue
        relative = pathlib.PurePosixPath(name).relative_to('extension')
        if '..' in relative.parts or relative.is_absolute(): raise ValueError('Unsafe VSIX path')
        path = target / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(archive.read(name))
PYCODE
}

apply_product_overlay_to_package

patch_spockify_kill_agent_host

patch_spockify_terminal_overlay

patch_spockify_editor_overlay

if [[ "$STRIP_COPILOT" -eq 1 ]]; then
  strip_copilot
fi

inject_remote_ssh

if [[ "$WITH_SPOCKIFY_AI" -eq 1 ]]; then
  inject_spockify_ai
  verify_spockify_ai_slots
fi

# Preserve IntegrityService verification after known workbench patches.
node --input-type=module - "$PRODUCT_JSON" <<'JSCODE'
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
const file = process.argv[2];
const product = JSON.parse(fs.readFileSync(file, 'utf8'));
for (const name of Object.keys(product.checksums || {})) {
  const data = fs.readFileSync(path.join(path.dirname(file), 'out', name));
  product.checksums[name] = crypto.createHash('sha256').update(data).digest('base64').replace(/=+$/, '');
}
fs.writeFileSync(file, JSON.stringify(product, null, 2) + '\n');
JSCODE
