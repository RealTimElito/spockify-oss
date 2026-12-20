# Spockify source-maintenance release candidate — 20 December 2026

This is a **candidate**, not a published release. It describes the public
source through `96fd2d400d0bd5e0711d4310c4df0d6c78800461` (merged
[PR #32](https://github.com/RealTimElito/spockify-oss/pull/32)). The latest
published GitHub release is still `ide-1.0.21`; that IDE binary was not rebuilt
from this source. No source-maintenance version or tag has been selected.

## Changes since the public source baseline

| Public change | Operator effect | Verification |
| --- | --- | --- |
| [PR #25](https://github.com/RealTimElito/spockify-oss/pull/25), merged at `ef17b5a0ed32729d11fbd875df7f5ba5285b4bb1` | The Harness workspace-cascade tests carry their harmless fixtures in the public test tree, so exported-source CI can execute them. No production runtime behavior changed. | [Postmerge Harness CI](https://github.com/RealTimElito/spockify-oss/actions/runs/50396614251) passed at that commit. |
| [PR #26](https://github.com/RealTimElito/spockify-oss/pull/26), merged at `a2514cbc53ba9a6fc413ab87343d390c385b671a` | The Cosign installer action uses its reviewed v4.1.4 pin. The installed Cosign tool remains v3.1.3. | [Postmerge Harness CI](https://github.com/RealTimElito/spockify-oss/actions/runs/50397518526) passed at that commit. |
| [PR #27](https://github.com/RealTimElito/spockify-oss/pull/27), merged at `2985b3316e0f3df8445ca9ddf80b7c053658907f` | The public chat router accepts `null` content for an assistant history message and sends empty text upstream; user, system and tool messages still require content. | Focused positive and negative validator/HTTP tests passed; [postmerge Harness CI](https://github.com/RealTimElito/spockify-oss/actions/runs/50412624161) passed at that commit. The wider router test suite remains non-green as described below. |
| [PR #28](https://github.com/RealTimElito/spockify-oss/pull/28), merged at `9338411c049ba0acf54eb50b5601e6bd020c2e15` | Cancelling a Harness shell retains its original process-group target for bounded escalation, rejects duplicate tool IDs and checks original-group ownership before delayed SIGKILL. | Focused cancellation tests and the 201-test Harness suite passed; [postmerge Harness CI](https://github.com/RealTimElito/spockify-oss/actions/runs/50557445394) passed at this exact commit. |
| [PR #29](https://github.com/RealTimElito/spockify-oss/pull/29), merged at `9a8b173bad96cb9cdea9778d382da6db951f4dca` | Added the public source-maintenance note and README link; runtime behavior is unchanged. | [Postmerge Harness CI](https://github.com/RealTimElito/spockify-oss/actions/runs/50641728784) passed at that commit. |
| [PR #30](https://github.com/RealTimElito/spockify-oss/pull/30), merged at `d66939cc14cd8af5d7105e3989afd8302abe1e22` | The coding Harness accepts exact `assistant.functions.read` / `.glob` aliases only when those tools were offered, and rejects hidden registered tool calls before execution. | Build, 208 Harness tests, clean-archive publication-boundary checks, separate model review and [postmerge Harness CI](https://github.com/RealTimElito/spockify-oss/actions/runs/50643549940) passed. This does not establish a successful coding-task run. |
| [PR #31](https://github.com/RealTimElito/spockify-oss/pull/31), merged at `27e4d955e84e67d691f16c84cada9e3ec35ca5ba` | Refreshed this candidate note through PR #30; runtime behavior is unchanged. | [Postmerge Harness CI](https://github.com/RealTimElito/spockify-oss/actions/runs/50644110802) passed at that commit. |
| [PR #32](https://github.com/RealTimElito/spockify-oss/pull/32), merged at `96fd2d400d0bd5e0711d4310c4df0d6c78800461` | The CLI no longer selects a shell LiteLLM master key for an unrelated remote base URL merely because a lab flag is set. Local loopback, literal RFC1918 and the exact configured `.local` lab host retain the fallback; explicit API keys and saved same-stack credentials keep their existing behavior. | The synthetic public test failed on the prior public source and passed after the correction. Clean public dependency installs/builds, 98 CLI tests, 75-file publication-boundary checks, separate source/dependency review and [postmerge Harness CI](https://github.com/RealTimElito/spockify-oss/actions/runs/50645261578) passed. No real credential or network request was used in the test. |

## Install and verification

The installation path is unchanged. For a CPU-only workstation, follow the
[Get Started guide](../README.md#get-started): copy `.env.example` to `.env`,
replace the documented secrets, then run `make up`. See the
[Docker guide](../docker/README.md) for engine and Compose prerequisites and
the optional GPU path. `make demo-gpu` requires a working NVIDIA driver and
container GPU access; source tests or Compose validation do not establish
native GPU compatibility.

The public source at `96fd2d400d0bd5e0711d4310c4df0d6c78800461` passed
the three hosted Harness CI jobs (`kernel`, `cli`, `production-secrets`) in
[run 50645261578](https://github.com/RealTimElito/spockify-oss/actions/runs/50645261578).
That run is source/build/CI evidence, not a clean installation, Fedora GPU
demonstration, or signed release-artifact verification. Check the exact release
commit and run the applicable build, regression, publication-boundary and
artifact checks again before creating a tag or publishing assets.

## Known limits and release boundary

- The reported Fedora 44 `make demo-gpu` failure has no available verbatim
  error, environment record or setup logs. No root cause or Fedora 44 native
  GPU fix is claimed. Do not disable SELinux as a generic workaround. The
  [Docker guide](../docker/README.md) documents current GPU preflight and
  diagnostic commands.
- The wider public router source suite has 13 inherited failures and one
  error on both the base before PR #27 and its corrected candidate. The
  focused null-assistant tests passed, and hosted CI passed; this is **not**
  a claim that the wider router suite is green.
- Cancellation is deliberately fail-closed if no original process-group
  member survives when escalation is due. A late child created by a TERM trap
  may therefore remain; unconditional descendant cleanup is not claimed.
- The qualified tool-name correction addresses one observed Harness failure.
  The preserved bounded coding attempt still completed zero of one tasks; no
  successful coding-task evaluation or installed CLI qualification is claimed.
- The CLI master-key correction was verified with synthetic keys on Node 22.
  No real-key transmission test, native Node 18 qualification, or installed
  CLI qualification is claimed.
- This candidate contains public general-purpose source and documentation.
  It does not include private OpenTest V3, Engineering Director, AOF,
  credentials, operational infrastructure, or private Git history.

Publication still needs an exact release commit, applicable human publication
review, artifact verification and release authorization. No public release,
IDE binary update or deployment is performed by this candidate.
