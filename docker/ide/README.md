# Experimental desktop container

Prefer the published extension in VS Code or an Open VSX editor. See [getting started](../../docs/GETTING_STARTED.md). This GUI container is not qualified for Fedora 44, SELinux display access or ARM64. Its Ubuntu 24.04 userspace does not establish host compatibility.

To inspect a container build, put exactly one approved AppImage in `docker/ide/payload/` and set `APPIMAGE_SHA256` to its entry in that release's reviewed `SHA256SUMS`. Then run `./docker/ide/run.sh --build` from a graphical session. An explicit HTTPS `APPIMAGE_URL` can replace the local payload, but the reviewed checksum remains required. There is no implicit old-version download.

The launcher retains existing Xauthority/Wayland authorization and SELinux enforcement. It does not grant X11 access, disable labels, or stop an existing `spockify-ide` container. If display or filesystem policy denies access, inspect the denial locally or use the native extension; do not disable operating-system protections. The application sandbox remains required.

This path shares the configured workspace, editor settings and optionally the host network (`SPOCKIFY_IDE_HOST_NET=1` by default). It is not a security isolation boundary. Review those mounts before use. No GPU or container qualification is implied by shell syntax checks.
