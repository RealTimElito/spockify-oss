# Spockify 1.1.0 release candidate

This version is being prepared. It is not yet a published or installation-qualified release.

## Changes

- Stock VS Code activation registers Tab completions through the stable API, preserving automatic suggestions and allowing Composer startup.
- Verified first-party coding packages include complete MIT notices; third-party terms are retained and inventoried.
- CLI context estimates include tool-call arguments and display remaining planning capacity.
- `SPOCKIFY_CONTEXT_WINDOW` configures the CLI planning window, with a 4,096-token reply reserve. It does not configure the model server's context window.
- Extension help, setup, downloads and issue links point to the canonical public repository.
- GPU recovery reports SELinux device denials without silently changing persistent host policy.
- Release candidates build from committed public inputs. Publication requires independent automated technical review, passing CI and approval of exact artifact digests.

## Compatibility and upgrade

Node.js 22 builds the portable packages; the pinned Code OSS desktop build requires Node.js 24.18.0. The extension's existing VS Code engine requirement remains `^1.85.0`; minimum-version editor acceptance is still pending.

Keep the original registry identity when upgrading: `GiggleByteAB.spockify` on VS Code Marketplace and `spockify.spockify` on Open VSX. Settings keys are unchanged. The packages differ in publisher metadata; their runtime payload must otherwise match.

The portable extension uses the existing flat codebase index fallback without native LanceDB. The CLI package's internal version remains 0.1.0; the distribution release is 1.1.0.

Remote SSH requires an operator-configured matching Code OSS server URL. This release does not provide a public remote-server bundle and refuses an incompatible automatic download.

## Qualification still required

Desktop AppImage/deb builds from reviewed public inputs, isolated native editor activation and upgrade tests, native Fedora 44 GPU testing, final SBOM and artifact approval, and external trusted-publisher policies. Source tests are not evidence of those checks.
