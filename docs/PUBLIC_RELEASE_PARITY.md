> Historical candidate record from 2026-12-26. The accepted 1.1.0 release subsequently completed qualification/publication; see [release process](PUBLIC_RELEASE.md). Statements below describe that earlier audit, not current release status.

# Public 1.1.0 candidate audit

Audit date: 2026-12-26. Public baseline: `96023c10e663dc69c02b1976b24d97ef73a64284`. Latest observed GitHub desktop release: `ide-1.0.21`. Both registries report 1.0.21, under different existing publishers. No open public PRs were present at initial inspection.

| Change | Accepted source / applicability | Dependencies and disclosure | Evidence / acceptance |
| --- | --- | --- | --- |
| Tool-call context accounting | Accepted source commit `398e6d769df16cf79c6fd08cbb7701f60ac7c3f8`; general coding harness | Existing harness; counts wire envelopes, no operator transport | Compaction regression tests and harness suite pass |
| CLI remaining-context HUD | Same source, adapted for ordinary coding | Shared estimator; only `SPOCKIFY_CONTEXT_WINDOW`, no private provider profile | CLI tests pass; planning estimate, not model-server capacity |
| Original task retention across compactions | Accepted source `9adf2f8c1277b1cab4656edac0b5edf16c2fc1f6`, integrated at `4600553c74eb38ddc9cc321f23a18a85f839f70b` | Two MIT Harness files only; no new dependencies or private runtime imports | Two regressions fail on the public baseline; repeated serialized compaction and userless-thread cases covered |
| Per-turn tool contract | Accepted general-purpose source integrated at `1377207ca1273a717fa4a2003b478dcfdb9b91a9` | Two MIT Harness files; no private transport, operational fixtures or runtime imports | Ten focused regressions cover restricted/empty tools, dynamic visibility, text-only protocols and caller overrides; nine fail on the public baseline |
| Terminal overlay bootstrap | Same source, exact self-contained IDE patch | Restores missing input for existing public extension test; not a desktop build-system backport | Public extension tests pass; native desktop not qualified |
| Canonical extension links | Public defect | Existing identities preserved; no permission expansion | Correct manifest, help, settings and download links |
| Host label filtering | Existing public regression test | General display helper only | Extension test passes |
| SELinux GPU diagnostics | Public launcher audit | Removes silent persistent boolean change; no protection disabled | Shell syntax and policy regression checks; Fedora report cause remains unknown |

The owner authorized MIT declarations for verified first-party public coding components. Independent provenance review supports shadow-workspace and the original desktop scripts; complete scoped notices now accompany those and existing MIT coding packages. The root LICENSE explicitly excludes separately licensed and third-party material. The SBOM includes embedded KaTeX and all 817 separately licensed skill components. AppImage runtime source/relink qualification remains required; see PUBLIC_LICENSES.md.

Already accepted public changes since 1.0.21 include coding-loop reliability, model/tool compatibility, local llama-server transport and branding updates. Their presence in main is not equivalent to artifact or native installation qualification. No private history was merged. Private operator transport/provider topology, AOF, Engineering Director and OpenTest V3 changes are excluded from this candidate.

The public export historically removes `apps/`, the desktop workflows and remote-SSH extension. The IDE input policy still requires those missing inputs. This branch restores a minimal public Linux build from the accepted source with pinned upstreams, scoped notices, maintained sandbox/integrity checks and an explicit Remote SSH setup requirement. Native desktop qualification remains pending; private desktop artifacts are not used as public build evidence.

Native Fedora 44 GPU, minimum-editor-version activation, isolated clean install/upgrade, complete desktop build, registry publication and independently downloaded 1.1.0 packages are not yet qualified. Insights cloning activity is not a verified user count.

The later synchronization-ledger increment was checked for applicability. Its native Ollama generated-ID correction belongs to a private transport implementation: the corresponding public planner uses only the OpenAI-compatible protocol and has no `ollama-0` generator. That private module and its protocol/provider dependencies are not copied. The public llama-server transport already preserves explicit zero temperature and forwards a bounded output-token limit. Broader private operator profiles and assessment streaming remain outside this public coding release.
