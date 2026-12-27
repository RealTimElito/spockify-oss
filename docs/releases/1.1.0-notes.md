# Spockify 1.1.0

## Changes

- Desktop upgrades refresh bundled extension metadata on the first launch, even when the underlying Code OSS version is unchanged.
- Stock VS Code activation registers Tab completions through the stable API, preserving automatic suggestions and allowing Composer startup.
- Optional terminal capture proposals no longer interrupt activation when unavailable in stable editors. Terminal selection/output context is available only when the editor permits those APIs. Older editors without shell-integration APIs use the existing remote filesystem bridge for terminal commands.
- Verified first-party coding packages include complete MIT notices; third-party terms are retained and inventoried.
- CLI context estimates include tool-call arguments and display remaining planning capacity.
- Generated Harness instructions reflect the tools actually offered on each turn, including restricted or empty tool sets and text-only tool protocols.
- Repeated context compaction preserves the original task after session serialization, alongside the latest instruction and retained tool result.
- `SPOCKIFY_CONTEXT_WINDOW` configures the CLI planning window, with a 4,096-token reply reserve. It does not configure the model server's context window.
- Extension help, setup, downloads and issue links point to the canonical public repository.
- GPU recovery reports SELinux device denials without silently changing persistent host policy.
- Release candidates build from committed public inputs. Publication requires independent automated technical review, passing CI and approval of exact artifact digests.

## Compatibility and upgrade

Node.js 22 builds the portable packages; the pinned Code OSS desktop build requires Node.js 24.18.0. The extension's existing VS Code engine requirement remains `^1.85.0`. Isolated native acceptance passed on VS Code 1.85.2 and 1.151.1, and the standalone Code OSS 1.129.1 desktop on Ubuntu 25.10 x86_64. The desktop reports its upstream editor version; the distribution and bundled extension are 1.1.0.

Keep the original registry identity when upgrading: `GiggleByteAB.spockify` on VS Code Marketplace and `spockify.spockify` on Open VSX. Settings keys are unchanged. The packages differ in publisher metadata; their runtime payload must otherwise match.

The portable extension uses the existing flat codebase index fallback without native LanceDB. The CLI package's internal version remains 0.1.0; the distribution release is 1.1.0.

Remote SSH requires an operator-configured matching Code OSS server URL. This release does not provide a public remote-server bundle and refuses an incompatible automatic download.

The upstream Copilot agent host is excluded because its API library does not establish redistribution rights for this application. Spockify's own coding extension and harness remain available. The separately licensed jschardet library includes complete preferred sources and a tested replacement route in `LGPL-LIBRARY-REPLACEMENT.md` within the desktop package.

Linux downloads include the AppImage, Debian package, both registry-specific VSIX files, CLI archive, checksums, CycloneDX SBOM and AppImage runtime source/relink kit. Install the Debian package with `sudo apt install ./Spockify-IDE_1.1.0_amd64.deb`; remove it with `sudo apt remove spockify-ide`. Keep your user profile to preserve settings. The AppImage retains Electron sandboxing and requires a host that supports it; it does not silently disable operating-system protections.

## Known limitations

Native tests cover installation, activation, upgrade settings, completion acceptance through the editor command, workspace reopening, cancellation and controlled provider-error recovery. Provider tests use a loopback fixture, not a model-quality benchmark or physical-keypress test. AppImage acceptance covers FUSE-mounted and extracted execution on Ubuntu 25.10; other hosts still need compatible sandbox and FUSE support. Native Fedora 44 GPU behavior remains unverified, and the original `make demo-gpu` failure cause is unresolved. The improved diagnostics are not a claim that the original failure is fixed.

Release qualification signatures are GitHub artifact attestations with a custom publication-qualification predicate, not build-provenance claims. Verification instructions are in `docs/PUBLIC_RELEASE.md`. Registry publication is verified independently for each channel.
