#!/usr/bin/env bash
# Prepare Spockify IDE icons from the owner-approved vector kit's raster set.
#
# Source of truth: assets/brand/spockify-app.svg and its approved PNG derivatives.
#
# Writes under apps/spockify-ide/product/icons/:
#   PNG sizes + code.png (Electron), plus workbench SVGs
#   (code-icon.svg, letterpress-*.svg, vscode-icon.svg).
# Optionally copies extension + ide-site favicons when --sync-sites is passed.
# After icons exist, build-appimage.sh runs brand-workbench-media.sh to overlay
# them into the packaged workbench (titlebar / about / letterpress / welcome).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
ICON_DIR="${ROOT}/apps/spockify-ide/product/icons"
SYNC_SITES=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --sync-sites) SYNC_SITES=1; shift ;;
    -h|--help)
      sed -n '2,16p' "$0" | sed 's/^# \?//'
      exit 0
      ;;
    *) echo "Unknown option: $1" >&2; exit 1 ;;
  esac
done

mkdir -p "$ICON_DIR"

MASTER="${ROOT}/assets/brand/spockify-app-1024.png"
[[ -f "$MASTER" ]] || { echo "Approved brand source missing: $MASTER" >&2; exit 1; }

python3 - "$MASTER" "$ICON_DIR" "$ROOT" "$SYNC_SITES" <<'PY'
import os, sys
from pathlib import Path
from PIL import Image

master_path, icon_dir, root, sync = sys.argv[1:5]
sync = sync == "1"
approved = Path(root) / "assets/brand"
use_approved = Path(master_path) == approved / "spockify-app-1024.png"
source = Image.open(master_path).convert("RGBA")
# Normalize to 256 master when smaller
if source.size != (256, 256) and not use_approved:
    source = source.resize((256, 256), Image.Resampling.LANCZOS)

def icon(size):
    if use_approved:
        path = approved / f"spockify-app-{size}.png"
        if not path.is_file():
            raise SystemExit(f"Approved brand raster missing: {path}")
        with Image.open(path) as raw:
            if raw.size != (size, size):
                raise SystemExit(f"Approved brand raster has wrong size: {path}")
            return raw.convert("RGBA")
    return source if size == 256 else source.resize((size, size), Image.Resampling.LANCZOS)

src = icon(256)
src.save(os.path.join(icon_dir, "spockify-ide-256.png"), optimize=True)
big = icon(512)
big.save(os.path.join(icon_dir, "spockify-ide-512.png"), optimize=True)
# Electron window icon path historically named code.png
big.save(os.path.join(icon_dir, "code.png"), optimize=True)

for s in (16, 24, 32, 48, 64, 128, 256, 512):
    im = icon(s)
    im.save(os.path.join(icon_dir, f"spockify-ide-{s}.png"), optimize=True)

ext = os.path.join(root, "extensions/spockify/media")
os.makedirs(ext, exist_ok=True)
src.save(os.path.join(ext, "spockify-icon.png"), optimize=True)
icon(128).save(
    os.path.join(ext, "spockify-icon-128.png"), optimize=True
)

if sync:
    for site in (
        os.path.join(root, "k8s/ide-site/www"),
        os.path.join(root, "sites/spockify-ide"),
    ):
        if not os.path.isdir(site):
            continue
        icon(128).save(
            os.path.join(site, "logo-128.png"), optimize=True
        )
        src.save(os.path.join(site, "logo-256.png"), optimize=True)
        icon(32).save(
            os.path.join(site, "favicon-32.png"), optimize=True
        )
        icon(64).save(
            os.path.join(site, "favicon.png"), optimize=True
        )

# Workbench brand SVGs (titlebar / about / letterpress / welcome).
# Embedded PNG keeps perfect fidelity with the Spockify app icon.
import base64, io

def png_b64(im, size=None):
    if size and im.size != size:
        im = im.resize(size, Image.Resampling.LANCZOS)
    buf = io.BytesIO()
    im.save(buf, format="PNG", optimize=True)
    return base64.b64encode(buf.getvalue()).decode("ascii")

def svg_embed(b64, w, h, opacity=None):
    op = f' opacity="{opacity}"' if opacity is not None else ""
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" '
        f'width="{w}" height="{h}" viewBox="0 0 {w} {h}"{op}>\n'
        f'  <image width="{w}" height="{h}" href="data:image/png;base64,{b64}" '
        f'xlink:href="data:image/png;base64,{b64}"/>\n'
        f"</svg>\n"
    )

code_b64 = png_b64(src, (128, 128))
open(os.path.join(icon_dir, "code-icon.svg"), "w").write(svg_embed(code_b64, 128, 128))
open(os.path.join(icon_dir, "vscode-icon.svg"), "w").write(svg_embed(code_b64, 128, 128))

def silhouette(im, light):
    rgba = im.convert("RGBA")
    out = Image.new("RGBA", rgba.size, (0, 0, 0, 0))
    px, opx = rgba.load(), out.load()
    w, h = rgba.size
    for y in range(h):
        for x in range(w):
            r, g, b, a = px[x, y]
            if a < 20:
                continue
            lum = (r + g + b) / 3
            if lum < 28 and a > 200 and max(r, g, b) < 40:
                continue
            strength = min(255, int(max(0, lum - 20) * 1.2))
            if strength < 8:
                continue
            opx[x, y] = (
                (20, 30, 45, min(220, strength))
                if light
                else (220, 240, 255, min(220, strength))
            )
    return out

sil_dark = silhouette(src, False)
sil_light = silhouette(src, True)
for name, sil, op in (
    ("letterpress-dark.svg", sil_dark, 0.35),
    ("letterpress-hcDark.svg", sil_dark, 0.45),
    ("letterpress-light.svg", sil_light, 0.30),
    ("letterpress-hcLight.svg", sil_light, 0.40),
    ("letterpress-sessions-dark.svg", sil_dark, 0.35),
    ("letterpress-sessions-light.svg", sil_light, 0.30),
):
    b64 = png_b64(sil, (260, 260))
    open(os.path.join(icon_dir, name), "w").write(svg_embed(b64, 260, 260, opacity=op))

print(f"Icons ready in {icon_dir} (master={master_path})")
PY
