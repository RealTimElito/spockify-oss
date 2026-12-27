#!/bin/bash
# Extract Spockify IDE AppImage into /opt/spockify-ide (no FUSE).
# Invoked from Dockerfile via `bash extract-appimage.sh` so Podman/buildah
# does not need SHELL=["/bin/bash","-c"] (often ignored).
set -euo pipefail

# Require one explicitly selected release payload and its reviewed checksum.
[[ "${APPIMAGE_SHA256:-}" =~ ^[0-9a-fA-F]{64}$ ]] || {
  echo "Set APPIMAGE_SHA256 from the reviewed release SHA256SUMS before building." >&2; exit 1;
}
shopt -s nullglob
payloads=(/tmp/payload/*.AppImage)
if [[ "${#payloads[@]}" -gt 1 ]]; then
  echo "Keep exactly one approved AppImage in payload/." >&2; exit 1
elif [[ "${#payloads[@]}" -eq 1 ]]; then
  cp "${payloads[0]}" /tmp/Spockify-IDE.AppImage
else
  [[ "${APPIMAGE_URL:-}" == https://* ]] || {
    echo "Provide an approved local AppImage or an explicit HTTPS APPIMAGE_URL." >&2; exit 1;
  }
  curl -fL --proto '=https' --proto-redir '=https' --connect-timeout 20 --max-time 600 --retry 2 -o /tmp/Spockify-IDE.AppImage "${APPIMAGE_URL}"
fi
printf '%s  %s\n' "${APPIMAGE_SHA256}" /tmp/Spockify-IDE.AppImage | sha256sum --check --strict

chmod +x /tmp/Spockify-IDE.AppImage
cd /tmp && ./Spockify-IDE.AppImage --appimage-extract
mkdir -p /opt
mv /tmp/squashfs-root /opt/spockify-ide
chmod u-s,g-s /opt/spockify-ide/usr/share/spockify-ide/chrome-sandbox 2>/dev/null || true
# rootless Podman (--userns=keep-id) must read app files (product.json is often 0600).
chmod -R a+rX /opt/spockify-ide
rm -f /tmp/Spockify-IDE.AppImage
rm -rf /tmp/payload
test -x /opt/spockify-ide/AppRun
