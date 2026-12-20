#!/usr/bin/env python3
"""Check the public static pages and editable diagram assets without network access."""
from __future__ import annotations

from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urlparse
import re
import sys
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
SITE = ROOT / "site"
SVG_NS = "{http://www.w3.org/2000/svg}"


class Page(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.references: list[tuple[str, str]] = []
        self.ids: set[str] = set()
        self.errors: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        values = dict(attrs)
        if values.get("id"):
            self.ids.add(values["id"] or "")
        if tag == "img":
            if "alt" not in values:
                self.errors.append("image missing alt attribute")
            if not values.get("width") or not values.get("height"):
                self.errors.append("image missing intrinsic dimensions")
        for attribute in ("src", "href"):
            if values.get(attribute):
                self.references.append((tag, values[attribute] or ""))


def check_page(path: Path) -> list[str]:
    parser = Page()
    parser.feed(path.read_text(encoding="utf-8"))
    failures = [f"{path.relative_to(ROOT)}: {message}" for message in parser.errors]
    for tag, ref in parser.references:
        parsed = urlparse(ref)
        if parsed.scheme or ref.startswith("//"):
            if parsed.scheme not in {"http", "https"}:
                failures.append(f"{path.relative_to(ROOT)}: unsupported URL scheme {ref}")
            continue
        if ref.startswith("/"):
            # Deployment routes are checked against the documented public route set.
            if ref.split("?", 1)[0] not in {"/", "/ide", "/chat", "/self-host", "/product", "/roadmap", "/downloads/spockify-docker.zip"}:
                failures.append(f"{path.relative_to(ROOT)}: undocumented root route {ref}")
            continue
        if ref.startswith("#"):
            if ref[1:] not in parser.ids:
                failures.append(f"{path.relative_to(ROOT)}: missing fragment {ref}")
            continue
        local = path.parent / parsed.path
        if not local.exists():
            failures.append(f"{path.relative_to(ROOT)}: missing local target {ref}")
    return failures


def check_svg(path: Path, require_desc: bool = True) -> list[str]:
    failures: list[str] = []
    raw = path.read_text(encoding="utf-8")
    tree = ET.fromstring(raw)
    if tree.tag != SVG_NS + "svg":
        failures.append(f"{path.relative_to(ROOT)}: no SVG root")
    if tree.find(SVG_NS + "title") is None or (require_desc and tree.find(SVG_NS + "desc") is None):
        failures.append(f"{path.relative_to(ROOT)}: missing title or description")
    if not tree.attrib.get("viewBox"):
        failures.append(f"{path.relative_to(ROOT)}: missing viewBox")
    banned = {"script", "foreignObject", "image", "metadata"}
    for element in tree.iter():
        if element.tag.rsplit("}", 1)[-1] in banned:
            failures.append(f"{path.relative_to(ROOT)}: disallowed SVG element {element.tag}")
        for key, value in element.attrib.items():
            if key.rsplit("}", 1)[-1].lower().startswith("on"):
                failures.append(f"{path.relative_to(ROOT)}: event handler {key}")
            if "href" in key.lower() or "url(" in value.lower() and "#" not in value:
                failures.append(f"{path.relative_to(ROOT)}: external SVG reference {key}")
    for marker in ("https://", "data:", "file://", "/home/", "192.168.", "10.1."):
        if marker in raw:
            failures.append(f"{path.relative_to(ROOT)}: forbidden marker {marker}")
    return failures


def check_markdown(path: Path) -> list[str]:
    failures: list[str] = []
    raw = path.read_text(encoding="utf-8")
    for ref in re.findall(r"\]\(([^)#]+)", raw):
        if ref.startswith("#") or urlparse(ref).scheme:
            continue
        if not (path.parent / ref).exists():
            failures.append(f"{path.relative_to(ROOT)}: missing Markdown target {ref}")
    return failures


def main() -> int:
    failures: list[str] = []
    pages = sorted(SITE.glob("*.html"))
    diagrams = sorted((SITE / "images").glob("*.svg"))
    for page in pages:
        failures.extend(check_page(page))
        raw = page.read_text(encoding="utf-8")
        if 'href="images/spockify-app.svg"' not in raw or 'href="images/favicon.ico"' not in raw or 'src="images/spockify-on-dark.svg"' not in raw:
            failures.append(f"{page.relative_to(ROOT)}: missing public logo or favicon")
        if raw.count('content="https://spockify.eu/ide/spockify-social.png"') != 2 or 'content="summary"' not in raw:
            failures.append(f"{page.relative_to(ROOT)}: missing local social card binding")
        if 'brand-symbol' in raw or '/ide/logo-128.png' in raw:
            failures.append(f"{page.relative_to(ROOT)}: obsolete brand mark")
    for diagram in diagrams:
        failures.extend(check_svg(diagram, require_desc=diagram.name not in {"spockify-app.svg", "spockify-on-dark.svg"}))
    for brand_svg in sorted((ROOT / "assets/brand").glob("*.svg")):
        failures.extend(check_svg(brand_svg, require_desc=False))
    for markdown in (ROOT / "README.md", ROOT / "docs/SITE.md"):
        failures.extend(check_markdown(markdown))
    for candidate, source in (
        (SITE / "images/spockify-on-dark.svg", ROOT / "assets/brand/spockify-on-dark.svg"),
        (SITE / "images/spockify-app.svg", ROOT / "assets/brand/spockify-app.svg"),
        (SITE / "images/favicon.ico", ROOT / "assets/brand/favicon.ico"),
        (SITE / "images/spockify-social.png", ROOT / "assets/brand/spockify-app-1024.png"),
        (ROOT / "assets/spockify-icon.png", ROOT / "assets/brand/spockify-app-1024.png"),
        (ROOT / "extensions/spockify/media/spockify-icon.png", ROOT / "assets/brand/spockify-app-256.png"),
        (ROOT / "extensions/spockify/media/spockify-icon-128.png", ROOT / "assets/brand/spockify-app-128.png"),
    ):
        if not candidate.exists() or candidate.read_bytes() != source.read_bytes():
            failures.append(f"{candidate.relative_to(ROOT)}: does not match published brand source")
    mark_paths = [node.get("d") for node in ET.parse(ROOT / "assets/brand/spockify-mark.svg").iter(SVG_NS + "path")]
    activity_paths = [node.get("d") for node in ET.parse(ROOT / "extensions/spockify/media/spockify-activity.svg").iter(SVG_NS + "path")]
    if mark_paths != activity_paths:
        failures.append("extensions/spockify/media/spockify-activity.svg: changed approved mark geometry")
    approved_wordmark_paths = [node.get("d") for node in ET.parse(ROOT / "assets/brand/spockify-on-dark.svg").iter(SVG_NS + "path")]
    banner = ET.parse(SITE / "images/spockify-banner.svg")
    embedded_wordmark = banner.find(f".//{SVG_NS}g[@id='approved-wordmark']")
    if embedded_wordmark is None or [node.get("d") for node in embedded_wordmark.iter(SVG_NS + "path")] != approved_wordmark_paths:
        failures.append("site/images/spockify-banner.svg: changed approved wordmark geometry")
    if ">S</text>" in (SITE / "images/spockify-banner.svg").read_text(encoding="utf-8"):
        failures.append("site/images/spockify-banner.svg: obsolete S glyph")
    if 'src="assets/brand/spockify-app.svg"' not in (ROOT / "README.md").read_text(encoding="utf-8"):
        failures.append("README.md: missing approved brand image")
    if not diagrams:
        failures.append("site/images: no editable SVGs")
    for failure in failures:
        print(failure, file=sys.stderr)
    if failures:
        return 1
    print(f"PASS: {len(pages)} static pages, {len(diagrams)} editable SVGs, README/site links and safety checks")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
