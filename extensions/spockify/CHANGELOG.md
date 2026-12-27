# Changelog

## 1.1.1

- Preserve parallel tool-call/result groups during context compaction.
- Reject invalid tool arguments before execution and apply coding-task preflight consistently.
- Improve compatible-provider and local-first setup documentation.
- Keep existing publisher identities, settings and credential storage.

The companion CLI fixes generic OpenAI-compatible provider discovery and piped-output truncation. Repository tooling adds read-only diagnostics and safer Compose startup/cleanup. Native Fedora 44 GPU compatibility remains unqualified; the original report awaits evidence.


## 1.1.0

- Correct repository, help, download and issue links to `RealTimElito/spockify-oss`.
- Count tool-call arguments when estimating context pressure in the shared coding harness.
- Correct filtering of infrastructure labels in model attribution.
- Package the existing MIT license notice and runtime dependencies explicitly.
- Register automatic Tab completion through the stable editor API so stock VS Code activation can finish.

The VS Code Marketplace identity remains `GiggleByteAB.spockify`. The Open VSX
identity remains `spockify.spockify`. Install updates from the same registry used
for the original installation to preserve the extension identity and settings.
The portable package uses the existing flat codebase index fallback; native
LanceDB is not bundled. The desktop distribution remains a separate installation.
