# Spockify source-maintenance release candidate — 20 December 2026

This is a **candidate**, not a published release. It describes the public
source through `8dfbb49bba04d0bf7b4434180a424c2dabc975da` (merged
[PR #36](https://github.com/RealTimElito/spockify-oss/pull/36)). The latest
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
| [PR #33](https://github.com/RealTimElito/spockify-oss/pull/33), merged at `95ddd1e5df137e23859f2f33b1fb3362b15bfe49` | Refreshed this candidate note through the CLI key correction; runtime behavior is unchanged. | [Postmerge Harness CI](https://github.com/RealTimElito/spockify-oss/actions/runs/50645969672) passed at that commit. |
| [PR #34](https://github.com/RealTimElito/spockify-oss/pull/34), merged at `22f82bfe68fb2a6648a85229ebdfab8214286cf6` | After five separate turns return the same successful file-read result, the Harness gives the coding agent one internal nudge to advance or state a blocker. Changed results, successful writes and read-only turns are not nudged; tool and permission controls are unchanged. | Clean public builds and 216 Harness tests passed, including eight synthetic loop cases. Independent source/publication review, clean-archive boundary checks over 75 frozen V2 files and all three [PR checks](https://github.com/RealTimElito/spockify-oss/actions/runs/50646755595) passed. No successful coding task or native installed run is claimed. |
| [PR #35](https://github.com/RealTimElito/spockify-oss/pull/35), merged at `0cbc0bbb6250229db34cdade6e73ad850b3bf1b2` | Refreshed this candidate note through PR #34; runtime behavior is unchanged. | [Postmerge Harness CI](https://github.com/RealTimElito/spockify-oss/actions/runs/50647325091) passed at that commit. |
| [PR #36](https://github.com/RealTimElito/spockify-oss/pull/36), merged at `8dfbb49bba04d0bf7b4434180a424c2dabc975da` | Equivalent successful reads now count toward the same bounded guidance across `read`/`read_file` aliases or redundant range arguments when the path and delivered bytes match. The existing threshold, successful-write guard and authority controls remain unchanged. | The new mock failed on prior private source and passed after correction. Clean public builds, 217 Harness tests, independent source/publication review and committed-archive boundary checks over 75 frozen V2 files passed. All three [PR checks](https://github.com/RealTimElito/spockify-oss/actions/runs/50650090895) and [postmerge checks](https://github.com/RealTimElito/spockify-oss/actions/runs/50650260402) passed at their exact commits. No live model retest or coding success is claimed. |

## Install and verification

The installation path is unchanged. For a CPU-only workstation, follow the
[Get Started guide](../README.md#get-started): copy `.env.example` to `.env`,
replace the documented secrets, then run `make up`. See the
[Docker guide](../docker/README.md) for engine and Compose prerequisites and
the optional GPU path. `make demo-gpu` requires a working NVIDIA driver and
container GPU access; source tests or Compose validation do not establish
native GPU compatibility.

The public source at `8dfbb49bba04d0bf7b4434180a424c2dabc975da` passed
the three hosted Harness CI jobs (`kernel`, `cli`, `production-secrets`) in
[run 50650260402](https://github.com/RealTimElito/spockify-oss/actions/runs/50650260402).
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
  A subsequent bounded diagnostic confirmed that the aliases resolved but
  still completed zero of one tasks after repeated reads. PR #34 introduced
  bounded guidance; PR #36 closes a source-level miss in counting equivalent
  reads. The transcript cannot establish whether that miss occurred or the
  internal guidance fired. No live retest followed PR #36; no successful
  coding-task evaluation or installed CLI qualification is claimed.
- The CLI master-key correction was verified with synthetic keys on Node 22.
  No real-key transmission test, native Node 18 qualification, or installed
  CLI qualification is claimed.
- The public Harness-client parity script reports `PHASE4-PENDING` because
  the private kernel bridge is absent from the OSS tree. The PR #34 source
  tests and hosted Harness CI pass, but public Phase 4 parity is not claimed.
- This candidate contains public general-purpose source and documentation.
  It does not include private OpenTest V3, Engineering Director, AOF,
  credentials, operational infrastructure, or private Git history.

Publication still needs an exact release commit, applicable human publication
review, artifact verification and release authorization. No public release,
IDE binary update or deployment is performed by this candidate.
