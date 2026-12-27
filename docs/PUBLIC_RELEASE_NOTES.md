# Spockify 1.1.1

## Reliability repairs

- Context compaction preserves complete parallel tool-call/result rounds instead of dropping a sibling result.
- Tool arguments are validated before execution; delegated coding tasks use the same permission and capability preflight as ordinary tools.
- Failed tools retain their diagnostic content for corrective feedback. One-shot CLI requests return nonzero for exhaustion, failure, cancellation or unavailable required input.
- The CLI recognizes generic OpenAI-compatible providers, defaults to loopback for new users, retains intentional saved provider settings, and drains piped output before exiting. `whoami` no longer prints API-key prefixes.
- Clean source CLI builds install locked dependencies in the required order.
- Compose treats `.env` as literal data, loads configuration before runtime selection, and honors an explicitly empty model-download list. New network bindings default to loopback.
- Podman uses its own GPU overlay; forced device mode and non-start commands avoid unnecessary CDI probe containers. Health checks have bounded requests, and GPU verification targets the selected Compose service.
- Cleanup retains unrelated containers and refuses automatic deletion of custom/symlinked storage. Startup does not change host SELinux policy, recursively relabel storage or regenerate system CDI files.
- `make doctor`, `make doctor-gpu` and `make doctor-report` provide read-only checks and inspected, sanitized support reports. See [Linux installation](LINUX_INSTALLATION.md) for precise qualification labels.
- Registry publication waits for package/listing visibility and supports upload-free verification-only recovery for one channel.

## Install and upgrade

Use `GiggleByteAB.spockify` on [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=GiggleByteAB.spockify) or `spockify.spockify` on [Open VSX](https://open-vsx.org/extension/spockify/spockify). Preserve the same identity when upgrading; settings keys and credential storage are unchanged. Offline users should select the corresponding VSIX from the GitHub release. Reload the editor after updating.

See [getting started](GETTING_STARTED.md) for provider configuration, first coding assignment, CLI source build, uninstall and rollback. Existing compatible remote inference requires no local GPU or Compose stack. Provider/model catalog success is not a model-quality or tool-calling guarantee.

The extension engine requirement remains `^1.85.0`. Portable packages are built with Node.js 22; the pinned Code OSS desktop build uses Node.js 24.18.0. The CLI's internal package version remains 0.1.0; this coordinated distribution version is 1.1.1. Desktop application metadata reports both upstream editor and distribution versions.

Linux downloads include the AppImage, Debian package, registry-specific VSIX files, CLI archive, checksums, SBOM and AppImage runtime source/relink kit. Install the Debian package with `sudo apt install ./Spockify-IDE_1.1.1_amd64.deb`; remove it with `sudo apt remove spockify-ide`, retaining user profiles if desired. The AppImage retains Electron sandboxing and requires compatible host support. First-party MIT and applicable third-party notices remain included; separately licensed libraries retain their source/replacement documentation.

## Qualification and limitations

The Fedora 44 original incident is awaiting reporter evidence. Independent userspace and simulated-runtime tests establish specific source repairs, not native SELinux, rootless GPU, CUDA or hardware qualification. No shared production/GPU environment was used. Complete Compose startup and real model performance remain separately qualified concerns.

CLI context remaining is a planning estimate, not model-server capacity. Cancellation can leave completed edits; inspect the diff before retrying. Session recovery depends on the client and saved state; no general cross-client resume guarantee is made. Remote SSH still needs an operator-configured matching Code OSS server URL. The portable extension uses the existing flat index fallback without native LanceDB.

The experimental GUI container requires an explicitly approved AppImage checksum and existing display authorization; Fedora/ARM64 display operation remains unqualified. The protected live website is deployed separately; repository website updates do not imply deployment. Accepted 1.1.0 artifacts and publications are unchanged.

Exact source identity, artifact checksums, native install/upgrade acceptance and registry receipts are retained in the release qualification and publication records. Tests using loopback providers demonstrate client behavior, not real-model quality. Publication requires independent review and all existing release gates.
