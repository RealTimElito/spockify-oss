# Spockify brand source

These 16 files are the owner-approved `spockify-logo-kit.zip` supplied on 20 December 2026, preserved without geometry or byte changes. The archive SHA-256 is `1701ce908345a76848a07f04ca4569bc88eb3c6eb76840bebd6e3c4a60f23d94`.

`spockify-mark.svg` is the transparent two-color mark; `spockify-app.svg` is the dark app tile and favicon source; `spockify-on-dark.svg` and `spockify-on-light.svg` are wordmarks for their named backgrounds. The ink and white variants are monochrome marks. Raster app sizes and `favicon.ico` are supplied originals, not generated in this repository.

The site copies only the exact wordmark, app SVG, ICO and 1024px app tile needed for its standalone preview, social card and protected static package. Existing glossy logo revisions remain in Git history. Do not mix the old glossy raster identity with these vectors in new presentation work.

## Use in this repository

| Source color | Hex | Role |
| --- | --- | --- |
| Navy | `#07121f` | App-tile background and dark surfaces |
| Cyan | `#60e5d6` | Primary mark |
| Blue | `#78a9ff` | Secondary mark stroke |
| Light text | `#f3f6fa` | Wordmark on dark surfaces |
| Ink | `#091c30` | Wordmark on light surfaces |
| White | `#ffffff` | Single-color mark where color cannot be used |

Use `spockify-on-dark.svg` on navy/dark backgrounds and `spockify-on-light.svg` on white/light backgrounds. Use `spockify-app.svg` or the matching supplied PNG size for square application icons; keep its dark rounded tile intact. Use `spockify-mark.svg` only where a transparent mark is needed and the background gives both colored strokes clear contrast. `spockify-ink.svg` and `spockify-white.svg` are monochrome alternatives. Do not stretch, crop, rotate, recolor or redraw the supplied path geometry. Keep the name/mark clear of nearby content by at least one quarter of the displayed mark width on each side.

For legibility in the current UI, use the full wordmark at 120 CSS pixels wide or larger, the transparent mark at 24 CSS pixels square or larger, and the app tile at 16 CSS pixels square or larger. These are repository presentation minima, not measurements supplied by the kit. The website uses a 154×40 CSS-pixel wordmark. Favor the SVGs for scale; use the supplied 16–1024px PNG sizes when a native application or store requires raster assets. The supplied ICO is the fallback browser icon.

## Application and release status

| Surface | Source status | Delivery status |
| --- | --- | --- |
| Public website and README | Exact kit vectors, ICO and app-tile social asset are in the public source; the banner embeds the supplied wordmark paths. | Source merge alone does not update `spockify.eu`; protected static binding and review remain separate. |
| Public IDE and extension | `assets/spockify-icon.png`, extension 128/256px icons and activity glyph use the kit. | Existing `ide-1.0.21` binaries remain immutable with the previous artwork. A later IDE package/release must rebuild and verify icons before claiming the installed app changed. |
| Public chat/Open WebUI | Existing `services/openwebui/branding/` and its built static assets retain previous artwork. | The approved 256px PNG is 11,967 bytes, while `services/openwebui/Dockerfile` currently rejects a favicon at or below 20,000 bytes. A separate branded-source change must replace that size heuristic with an image format/dimension check, generate the kit's missing 96/180/192px variants, build the image, and review it before release. No chat image or live service is updated by this website PR. |
| Protected IDE/download pages | Current protected static package has its own icon keys. | The disabled binding candidate must explicitly include kit-sized logo and favicon bytes, test the exact rendered package, and obtain protected deployment review. |

The original approved files are the only identity source. The older glossy icons remain available through Git history for provenance, not as a second current design system.
