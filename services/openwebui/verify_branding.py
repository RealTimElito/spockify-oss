#!/usr/bin/env python3
"""Fail a chat image build if the approved brand source is absent or malformed."""

from __future__ import annotations

import hashlib
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

from PIL import Image

ROOT = Path(sys.argv[1])
ORIGINALS = {
    "apple-touch-icon.png": "3d9707b7fbba4a7f50348a5a217b5c5ec6551f7c24f098054d5d5d08ffd8ea35",
    "favicon-96x96.png": "d68c7b9e0f245c8781dd0359cb1f64250ae074ed15d48f34546c15cc1a36bfa3",
    "favicon-dark.png": "093b7b2a5d6236a3120f9e0635200d30aa6c17016b6e0e467b011f7cd695e04d",
    "favicon.png": "093b7b2a5d6236a3120f9e0635200d30aa6c17016b6e0e467b011f7cd695e04d",
    "favicon.ico": "a3535ee05c1835d80ef80c11e4fc9b607410fdfd2b03f0a1c21592ce21019ad8",
    "favicon.svg": "3338ff01708a1f3ed97cb768787a6e85e077b9ae9cd8fb24f0f167522e903e29",
    "logo.png": "d68c7b9e0f245c8781dd0359cb1f64250ae074ed15d48f34546c15cc1a36bfa3",
    "site.webmanifest": "df04568126c6df33934502d2b2d79af8cabe3a9b185bc52d757ba1b5d90f22d5",
    "splash-dark.png": "093b7b2a5d6236a3120f9e0635200d30aa6c17016b6e0e467b011f7cd695e04d",
    "splash.png": "093b7b2a5d6236a3120f9e0635200d30aa6c17016b6e0e467b011f7cd695e04d",
    "web-app-manifest-192x192.png": "a39269bf0c487cc11357320992b4c5fb4a1f601c22de0acfdaf9ca3b7adc5748",
    "web-app-manifest-512x512.png": "b4107ec1ce92447e293e3d043b471a25a3afdfeb3280a3778a97d69137af3871",
}
SIZES = {
    "favicon.png": 256,
    "favicon-dark.png": 256,
    "favicon-96x96.png": 96,
    "apple-touch-icon.png": 180,
    "web-app-manifest-192x192.png": 192,
    "web-app-manifest-512x512.png": 512,
    "logo.png": 96,
    "splash.png": 256,
    "splash-dark.png": 256,
}


def verify() -> None:
    for name, expected in ORIGINALS.items():
        path = ROOT / name
        if not path.is_file() or hashlib.sha256(path.read_bytes()).hexdigest() != expected:
            raise ValueError(f"missing or changed approved Spockify brand source: {name}")
    if ET.parse(ROOT / "favicon.svg").getroot().tag != "{http://www.w3.org/2000/svg}svg":
        raise ValueError("approved favicon has no SVG root")
    for name, size in SIZES.items():
        with Image.open(ROOT / name) as image:
            image.verify()
        with Image.open(ROOT / name) as image:
            if image.format != "PNG" or image.size != (size, size):
                raise ValueError(f"invalid Spockify brand raster: {name}")


if __name__ == "__main__":
    try:
        verify()
    except (OSError, ValueError, ET.ParseError) as error:
        raise SystemExit(f"ERROR: {error}") from error
