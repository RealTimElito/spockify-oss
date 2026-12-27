# Public release engineering

See the [completed 1.1.0 publication record](releases/1.1.0-publication.md) for registry results, installation links and propagation handling.

Ordinary public releases have standing owner authorization. Each release still requires independent automated technical review, CI, licensing and publication-boundary checks, exact package inspection and installation qualification. Automated review is not human security review. Existing platform protections remain authoritative.

## Workflow identity and one-time setup

| Field | Value |
| --- | --- |
| GitHub owner | `RealTimElito` |
| Repository | `spockify-oss` |
| Workflow filename | `public-release.yml` |
| Workflow reference | `RealTimElito/spockify-oss/.github/workflows/public-release.yml@refs/heads/main` |
| Environment | `public-release` |
| Allowed deployment branch | `main` |
| Marketplace publisher / extension | `GiggleByteAB` / `spockify` |
| Open VSX namespace / extension | `spockify` / `spockify` |

Create policy `Spockify public release` in [Marketplace publisher settings](https://marketplace.visualstudio.com/manage/publishers/GiggleByteAB), under Trusted Publishing, with the owner, repository, workflow filename and environment above.

In [Open VSX trusted publishers](https://open-vsx.org/user-settings/trusted-publishers), select GitHub Actions and namespace `spockify`, then the same owner, repository, workflow and environment. Where a branch field is available, set `main`. Account ownership and any required publisher agreements must be handled by the owner; automation never accepts agreements.

The [GitHub environment](https://github.com/RealTimElito/spockify-oss/settings/environments) uses a custom deployment branch policy allowing only branch `main`, without a new recurring reviewer gate. The registry trust also binds the workflow filename. PR jobs have no OIDC permission.

Marketplace officially requires vsce 4.0.0 or later and Node 22 or later. This pipeline pins vsce 4.1.1 and ovsx 1.5.0 with a committed npm lockfile. Both CLIs support existing VSIX files with OIDC. Open VSX's live `/api/version` advertises `trustedPublishingAudience: https://open-vsx.org`. Namespace policy activation requires the owner's authenticated session; public API support alone does not prove account setup.

Sources: [Microsoft publishing documentation](https://code.visualstudio.com/api/working-with-extensions/publishing-extension), [Open VSX CLI documentation](https://github.com/eclipse-openvsx/openvsx/blob/main/cli/README.md).

Both registry policies were verified through successful OIDC publication of 1.1.0. No long-lived publisher PAT fallback is authorized. Diagnose trust or propagation failures while preserving published artifacts. Never put tokens in issues, logs, source or chat.

## Candidate and publication

1. Update `release-intent.json`, version metadata and release notes in a PR. The candidate workflow runs without publisher credentials and stages committed inputs through `release_inputs.py`.
2. Build and independently inspect candidates. `build-public-candidate.py` builds extension and CLI candidates, checks archive boundaries, and emits checksums, a runtime dependency SBOM and source manifest. It does not approve publication. The desktop builder stages the same commit, verifies pinned upstream revisions and produces Linux x86_64 installers with the exact Open VSX candidate embedded.
3. Have a separate review agent inspect the actual diff, dependencies, licenses, workflow and exact packages. Address findings and obtain a recheck. Record it as independent automated technical review, never a GitHub human approval.
4. Merge only qualified source, then require Harness CI on the exact merge commit. Build final artifacts from that commit. Do not rebuild after approving their digests.
5. Commit independently qualified artifact records to `scripts/release-artifacts.json`, preserving its existing schema. `docs/releases/independent-review.json` records the source commit, separate implementer/reviewer, no unresolved findings, reviewed publishing file hashes and exact artifact hashes. The implementation agent must not invent this evidence.
6. Run `public-release.yml` on main with the successful post-merge candidate run ID, version and publication channel. The gate requires the full coordinated artifact set, approval ledger, independent review and exact-commit CI. Missing desktop artifacts fail closed.
7. Publish the exact qualified package through the official CLI using OIDC; no version argument or rebuild is passed. GitHub uses its built-in workflow token.
8. Download and compare the published artifacts. Record each channel separately. Publication is incomplete until registry/download and isolated installation checks pass.

The candidate workflow builds CLI/VSIX packages with Node 22 and Linux desktop installers with pinned Node 24.18.0. The AppImage launcher is built from pinned source with a separately published source/relink kit. Toolchain images/packages are acquired separately and are not redistributed in that kit. Native acceptance, full license obligations, and independent artifact approval remain mandatory. No successful source build alone qualifies a release.

The qualification gate waits up to 30 minutes per exact commit for pending CI and rejects completed failures. Before publication, an isolated job signs all qualified artifact hashes using GitHub attestations. Its custom predicate records the original source commit and the separate review/ledger commit; it is a release qualification statement, not build provenance. The signing job has OIDC and attestation permission but cannot create releases, install dependencies, or execute repository build scripts. Verify a downloaded artifact with `gh attestation verify FILE --repo RealTimElito/spockify-oss --predicate-type https://github.com/RealTimElito/spockify-oss/attestations/release-qualification/v1` and inspect the source/review commits in the result. Registry-added signatures remain separate from this statement.

## Partial failures

Preserve published bytes and versions. Re-run only the outstanding channel using the same successful candidate run and approved digests. Existing registry versions are downloaded and compared before skipping publication; a mismatch fails. GitHub assets are never overwritten and historical releases are never deleted. Investigate propagation delays or service failures before retrying; never bump a version solely to evade a transient error. A defective shipped package requires a separately reviewed corrective release.

## Local preparation

Use a new output directory outside the checkout:

```sh
npm ci --prefix scripts/release-tools --ignore-scripts
python3 scripts/build-public-candidate.py --output /path/to/new/candidate
# Use Node 24.18.0 for the next command:
python3 scripts/build-public-desktop.py --candidate /path/to/new/candidate
python3 -m unittest discover -s scripts/tests -p test_public_release.py
```

The candidate directory retains staged inputs, portable runtime trees, artifacts and manifests. CLI smoke testing uses `node /path/to/candidate/cli/spockify/dist/index.js --help`. Do not install a candidate into a user's active editor profile. Native acceptance must use isolated user-data and extension directories, including upgrade from each registry's 1.0.21 package.

## Registry propagation and verification-only recovery

Registry verification retries transient visibility/network failures within a shared 300-second policy budget for the downloaded package and listing. The request timeout and job timeout bound individual reads and the overall job; this is not exact wall-clock interruption of a trickling response. Authentication, TLS validation, payload and integrity failures remain terminal.

If an upload succeeded but verification failed, inspect the channel and resume `public-release.yml` with the original `candidate_run`, the single outstanding `channel`, and `verify_only=true`. This route performs bounded package/listing verification without calling either upload tool. It cannot target `all` or `github`. Successful verification retains a channel-specific JSON receipt. Preserve successful channels and the original candidate; do not rebuild, increment versions or recreate a release to solve propagation delay.

Ordinary channel resumption first probes the requested exact version and skips an existing upload. External trusted-publishing bindings remain owner `RealTimElito`, repository `spockify-oss`, workflow `public-release.yml`, environment `public-release`, with `main` constrained by GitHub. No long-lived registry token fallback is used.
