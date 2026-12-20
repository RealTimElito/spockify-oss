# Spockify harness kernel

Shared coding-agent loop for CLI, IDE, and lab. Extracted from `packages/spockify-cli/src/agent/*` per harness plan Phase 0.

## Phases (status 2026-09-19)

| Phase | Status |
|-------|--------|
| 0 Extract | Done |
| 1 Control | Done — parallel, kill, task, replay, compact tests |
| 2 Beat gaps | Done — cascade L0–L4, READ_REQUIRED (last K=3), session grants/revoke |
| 3 Extensibility | Done — skills, hooks, napkin; MCP stays `@spockify/mcp` |
| 4 Unify clients | Done — CLI + IDE →`runHarness`; lab default exec via `lab-kernel-stdio` / `kernel_bridge`; tip-50 `apply_writes`/`run_shell` under `_archive/tip50/` behind `SPOCKIFY_LAB_LEGACY_PYTHON_TOOLS=1` only; `check_harness_clients.sh` GREEN |
| 5 Eval | Partial — default scored driver is `@spockify/harness` `runHarness`; freeze sqlfluff-1625 N=1 not-resolved (card exists; park re-runs until planning evidence — wrong-logic vs one-line gold). Lite mini-SWE board Separate Partial **70/300** parked. Offline SCORECARD-10 + L0-extra. No SWE board %, no OpenCode/Wichy parity |

## Decision record

**The router never executes workspace tools.** `services/router` picks models, runs Heavy chat workers, and grounds search. File/shell/task tools live only in `@spockify/harness` (and IDE apply UX that consumes the same event stream). A PR that adds `read_file` / `shell` execution inside the router is rejected.

Doer (build/agent): a final turn with zero tools and no structured `done` / `blocked` line gets **one** continue inject, then the loop stops. The `done` event carries `reason`: `verified` only when the verifier ledger recorded a passing `run_tests` / allowlisted test command; prose "done" is `unverified`. Max turns is `exhausted`. Provider errors are `failed`. User abort is `cancelled`.

Grant/revoke are host-only (CLI `/revoke` and user confirm). `run_tests` uses the same policy broker as `shell` and rejects metacharacters. Mutating tools are serialized. Workspace paths are canonicalized (symlink escape denied).

Shell cancellation on Linux sends SIGTERM to the detached process group, then may send SIGKILL within a five-second window. Delayed group escalation is allowed only while at least one member whose PID, start time and group membership were observed before SIGTERM remains alive; it still works if the shell leader exits while such a member survives. A TERM trap can create a **new** child after that snapshot and exit. If no original member remains, the registry refuses to signal the bare group number because it may have been reused. Thus cancellation is bounded best effort for late-spawned descendants, not a guarantee that every descendant is terminated. The local regression suite covers both successful escalation and this fail-closed limit; production environments needing unconditional descendant cleanup require a separately qualified stable job or cgroup boundary.

## Isolated runner (A-03 incremental)

Env-gated OS jail for `shell` / `run_tests`. This is **not** a multi-tenant worker pool or a host Docker-socket runner. Each spawn gets a `SPOCKIFY_JOB_ID`; the engine socket is never mounted. Isolated jobs are admitted through a local job store (`$XDG_RUNTIME_DIR/spockify-jobs/<workspace>` or `SPOCKIFY_JOB_DIR`; not inside the workspace bind) with a concurrency cap and a redacted audit JSONL — still not an authenticated control plane. Gate status: [`docs/PRODUCTION_READINESS.md`](PRODUCTION_READINESS.md).

| Profile | What runs |
|---|---|
| Workstation (default) | Host `bash`. No bubblewrap/podman. Path jail + no-symlink still apply. |
| `SPOCKIFY_ISOLATED_RUNNER=bwrap` | bubblewrap: workspace bind, `--clearenv`, read-only OS trees, minimal `/dev` + `/etc` allowlist, `--seccomp` deny-list BPF (production fail-closed if missing), `--unshare-net` / `--unshare-pid` / ipc / uts / user-try, `--cap-drop ALL`, `--new-session`, per-job hostname, capped `/tmp`, `ulimit` AS/nproc/nofile. Explicit `bwrap` does not fall through to podman. |
| `SPOCKIFY_ISOLATED_RUNNER=podman` | `podman run --name --network none --cap-drop ALL --read-only --memory --pids-limit` with `SPOCKIFY_ISOLATE_IMAGE`. No docker.sock. Explicit `podman` does not fall through to bwrap. |

Optional `SPOCKIFY_ISOLATE_UID` / `SPOCKIFY_ISOLATE_GID` map the job to that uid **after** the workspace is writable to it. Default keeps the calling user so edits work.

Production fail-closed:

```bash
export SPOCKIFY_PRODUCTION=1          # or SPOCKIFY_PROFILE=production
export SPOCKIFY_ISOLATED_RUNNER=bwrap # or podman
# install bubblewrap (or podman). Missing binary → IsolationRequiredError at spawn.
```

`./docker/run.sh` with the production profile also requires loopback `SPOCKIFY_API_BIND` / `SPOCKIFY_ROUTER_BIND`, digest-pinned images (or tree `:local`), and the isolated-runner env. It writes `$XDG_CONFIG_HOME/spockify/isolation.env` (or `SPOCKIFY_HOST_ISOLATION_ENV`) so host CLI/IDE pick up the same flags. Silent fallback to host bash is a bug. Optional caps: `SPOCKIFY_ISOLATE_AS_KB`, `SPOCKIFY_ISOLATE_NPROC`, `SPOCKIFY_ISOLATE_NOFILE`, `SPOCKIFY_ISOLATE_TMPFS_BYTES`, `SPOCKIFY_ISOLATE_MEMORY`. See [`docs/RUNBOOKS.md`](RUNBOOKS.md).

Mid-think coding spawn: parent must emit structured `SPAWN_CODING:[…]` or a `task` tool call (no prompt stanza). Default cap **1** child (canary path); compose may set `SPOCKIFY_CODING_SPAWN_MAX=2` later. One round per user turn. Children cannot nest. Hard child timeout → `blocked:timeout` digest. Off with `SPOCKIFY_CODING_SPAWN=0`. Chat SPAWN stays on the router; do not import `midthought_spawn.py`.

Session pin: CLI header and IDE badge show `harness=<id> · <tag> · think=<level>`, or `auto → <tag> think=<level>` after the session picker. Usage: [`docs/CODING_MODELS.md`](CODING_MODELS.md).

Session-start picker (`pickSessionModel` in `@spockify/harness`): once per Agent/build session, **before tools**. Returns `{model, think}` only — no shell, no workspace tools. Default **20b think=off**. Auto may call a tool-less LiteLLM recommend; if the call fails, keep the default (never keyword-route). Auto may only choose `gpt-oss-20b` / `gpt-oss-120b` — never `pool: lab` or unpublished lab ids (`devstral-small-2`, `devstral-2`, `qwen3-coder-30b-a3b`). User `--model` skips the picker. After the first write, Auto cannot swap the worker. Attach ≤2 skills by name. Task children inherit the parent model tag.

Coding dropdown is the **same** picker: prod 20b/120b, explicit prod `qwen3.8-flash-next-ud-UD-Q3_K_XL` (not an Auto choice), plus a **Lab models** section (`promoted: false`). Pin with `--model <id>` or the dropdown. `spockify model lab` lists candidates only. One `spockify` binary — do not treat `spockify lab` as the path to Devstral/Qwen. `devstral-2` warns evicts 120b-hot. Lab Qwen canonical is Instruct Q4/Q8, not fp16. Do not promote lab rows to prod without a fixture CARD. No DeepSeek orch.

Heavy ensemble is **not** a coding harness (see `docs/BENCH.md`). Chat mid-thought SPAWN stays on the router (`docs/MIDTHOUGHT_SPAWN.md`).

Phase 4 gate: `scripts/bench/check_harness_clients.sh` must print `PHASE4-GREEN: single loop body in packages/spockify-harness`.
(This is the **harness unify** contract — not the IDE Composer “Phase 4” plan in `docs/SPOCKIFY_IDE_PHASE4_COMPOSER_PLAN.md`.)

## Canary pack

Regression pack: `packs/canary-v1.json`. CI lock (`docker/test/canary-pack.test.sh`):
`calc` stays `family=pytest-fix` and **`max_rounds=1`** — do not loosen.

**Red policy (SoT):**

- Canary **red** after a harness PR → **revert the PR**. Do not prompt-salvage to green.
- Red **catalog/pin** → revert the pin only; keep mid-think spawn.
- Default kernel must stay canary-green before third-party harness plugins count as profile-ready ([`HARNESS_PROFILE.md`](HARNESS_PROFILE.md)).

## API

```ts
import { runHarness, ToolRegistry, registerHarnessTools } from '@spockify/harness';

for await (const ev of runHarness({
  transport,
  session,
  registry,
  policy: { mode: 'build', maxTurns: 48 },
  signal,
})) {
  // status | model | text | thinking | toolStart | toolResult | toolKilled |
  // loopWarning | compact | taskSpawn | taskDone | askUser |
  // done (reason: verified|unverified|blocked|cancelled|exhausted|failed) | error
}
```

`runAgentTurn` remains for CLI REPL compatibility; it is the same loop.

## Policy fields

| Field | Defaults | Notes |
|-------|----------|-------|
| mode | ask \| agent \| plan \| build | plan≈ask; build≈agent |
| maxTurns | 12 / 48 / 80 | Hard cap 80 |
| parallelTools | true | Phase 1; `--seq-exec` → false |
| loopWindow / loopThreshold | 20 / 5 | Identical tool signature window |
| writeRequiresRead | true | Off only yolo + explicit flag; last K=3 reads |
| editCascade | true | L0 exact → L1 ws-norm → L2 anchors → L3 hunk → L4 refuse |
| thinking | off…heavy | Passed to transport; Heavy does not spawn coding workers |
| userPinnedThink | false | Auto keeps this think level instead of the picker's |

## Tools (Phase 0+)

read / read_file, grep, glob / glob_file_search, apply_patch (SEARCH/REPLACE only, plus a bare `@@ -l,s +l,s @@` unified-hunk fallback — real `diff --git` / `--- a/` unified diffs with file headers still get a hard reject pointing the model at SEARCH/REPLACE), shell / bash, run_tests (fail-object), git_snapshot / git_reset, todowrite, write_file (READ_REQUIRED), edit_file.

## MCP (Model Context Protocol) — MVP

`packages/spockify-harness/src/mcp.ts` + `@spockify/mcp` (stdio JSON-RPC client, now real newline-delimited framing per the MCP spec — the earlier LSP-style `Content-Length` framing never worked against a real MCP server and had no test). Scope is intentionally small:

- **Config**: `<cwd>/.spockify/mcp.json` → `{ "servers": [{ "name", "command", "args"?, "env"?, "allowlist"? }] }`. Missing file or empty `servers` is a true no-op — zero env checks, zero spawns, default `runHarness` behavior is unchanged.
- **Discovery + invoke**: each configured server's tools are listed once at attach time and registered on the same `ToolRegistry` as `mcp__<server>__<tool>`. There is no second tool-call path — calling an MCP tool goes through the exact confirm/yolo/plan-mode broker as `shell`, because every MCP tool is registered `mutates: true` (an external server's side effects are unknown to the harness).
- **Isolation stays fail-closed**: in a `SPOCKIFY_PRODUCTION` profile, `McpToolHost.attach` throws `IsolationRequiredError` unless the operator sets `SPOCKIFY_MCP_ALLOW_PRODUCTION=1` **and** `SPOCKIFY_ISOLATED_RUNNER` actually resolves (bwrap/podman). No docker.sock, no silent bypass. Workstation default is unaffected.
- **CLI wiring**: `spockify` (non-eval coding sessions) loads `.spockify/mcp.json` if present and attaches before the turn loop; `pentest-eval` sessions do not get this (separate closed tool surface, see `PENTEST_EVAL.md`). IDE wiring is not done this pass.
- **Not done**: Streamable HTTP transport, resources/prompts (tools only), per-tool mutates override, remote/sandboxed MCP server execution beyond the production gate above.

Tests: `packages/spockify-mcp/test/client.test.ts` (ndjson wire protocol against a fixture stdio server) and `packages/spockify-harness/test/mcp.test.ts` (config loading, tool registration, broker routing, production fail-closed).

## Eval honesty

Default scored SWE driver: `spockify bench swe --driver harness` → `@spockify/harness` `runHarness` (`scripts/bench/run_harness_swe_one.py`). Legacy mini-SWE remains available as `--driver mini`. Do not claim harness wins in `BENCHMARK_COMPARISON.md` without instance id, model digest, harness SHA/version, evaluator report, and traces on the card. OpenCode same-model rows: `scripts/bench/run_opencode_swe_one.py`. Phase 5 stays **Partial**: freeze card exists for sqlfluff-1625 (N=1 not-resolved ≠ Lite board %). Allowed public line only — see [`BENCHMARK_COMPARISON.md`](BENCHMARK_COMPARISON.md). Product chat/router images stay pinned for this catalog/picker work.

Agentic pentest-eval console (`spockify pentest-eval`), skill drop-in paths, and operator flags: [`docs/PENTEST_EVAL.md`](PENTEST_EVAL.md).

Keep the historical Lite `sqlfluff__sqlfluff-1625` / gpt-oss-20b **pass@1 = 0** (~56 min) row; do not delete or retune prompts to flip it.

## Tracking (open)

- Pluggable harness profile v0 — see `docs/HARNESS_PROFILE.md` (default remains `runHarness`):
  - **P0** Done — this profile doc + `packages/spockify-harness/schema/harness-event.v0.json` (matches `HarnessEvent`)
  - **P1** Done — `@spockify/harness-host` stdio JSONL; `spockify --harness spockify` unchanged default
  - **P2** Done — `spockify harness list | test | use`; test cards include harness id
  - **P3** Done — optional `@spockify/harness-adapter-external` only (not under `services/`, not a compose dep)
  - **P4** Done — lab, CLI, and IDE read the same harness yaml (`~/.spockify/harnesses/<id>.yaml`, project `.spockify/harness.yaml`, `spockify harness use`). Session/lab HUD shows the harness id. Missing or broken plugin command errors and falls back to the Spockify kernel (`lab-kernel-stdio` / `runHarness`); yaml is opt-in and the default stays kernel.
- Scored SWE-Lite / Verified on `@spockify/harness` (not mini-SWE wrapper)
- MCP tool proxy via `@spockify/mcp`

## Tracking (done — do not re-open without a failing test)

- Edit cascade L0–L4 (`editCascade.ts` + `editCascade.test.ts` + ws_cascade fixture)
- WRITE guard READ_REQUIRED with last K=3 read window
- Session grants + `/revoke` (`PermissionMemory`)
- Kill registry, task cascade, loop detect, atomic compact rollback
- IDE `agentLoop` → `runHarness` (private body archived under `_archive/`)
- Lab default exec on `runHarness` via stdio; tip-50 tools archived (`SPOCKIFY_LAB_LEGACY_PYTHON_TOOLS=1` only)
