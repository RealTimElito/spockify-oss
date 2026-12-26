# Changelog

## 1.1.0 — candidate, not published

- Correct repository, help, download and issue links to `RealTimElito/spockify-oss`.
- Count tool-call arguments when estimating context pressure in the shared coding harness.
- Correct filtering of infrastructure labels in model attribution.
- Package the existing MIT license notice and runtime dependencies explicitly.

The VS Code Marketplace identity remains `GiggleByteAB.spockify`. The Open VSX
identity remains `spockify.spockify`. Install updates from the same registry used
for the original installation to preserve the extension identity and settings.
The portable candidate uses the existing flat codebase index fallback; native
LanceDB is not bundled. Desktop installers require separate qualification.
