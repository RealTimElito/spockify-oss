# Public website source

`site/` is the public, editable source for Spockify's static marketing pages. `site/index.html` is the proposed apex homepage; `site/styles.css` is the shared stylesheet; `site/images/*.svg` contains editable architecture illustrations. The other existing pages are `site/product.html`, `site/self-host.html`, and `site/roadmap.html`.

The product page has a progressively enhanced architecture explorer. Its component descriptions are native HTML `details` elements that remain usable without JavaScript. The map opens and focuses the selected explanation when scripting is available. The eight SVGs are editable public-source illustrations: seven explain architecture or documented profiles, and one is a branded banner. Current and proposed components are labeled separately.

The live website currently serves `/` as the static homepage, `/chat` as the authenticated web application, `/ide` as the IDE/download area, and `/self-host`, `/product`, and `/roadmap` as static pages. Public source merging alone does **not** update those live routes. A separately reviewed static package and protected deployment are required. Asset URLs used by a deployed homepage must be included in that package; deploying HTML without its `images/` assets would break the diagrams.

The protected site binding serves the apex from `home.html`, `/product` from `product.html`, and static files under `/ide/`. The public `site/index.html` therefore maps to `home.html` for a deployment package, while `site/product.html` maps to `product.html`. The protected ConfigMap currently uses flat file keys and its `styles.css` belongs to the IDE page. A reviewed deployment package for this source revision must add separate flat keys for the eight existing conceptual SVGs, `public-ide-synthetic-session.png`, `spockify-on-dark.svg`, `spockify-app.svg`, `favicon.ico`, `spockify-social.png`, `architecture.js`, and a separate public stylesheet (`public.css`); rewrite all four pages' relative asset references to `/ide/<key>`. Existing deployed pages do not gain new assets through a source merge. Copying public relative paths unchanged would send apex `/images/*`, `/architecture.js`, and `/styles.css` to unrelated routes. Keep `/chat`, `/api`, `/ws`, `/_app`, `/static`, `/oauth`, and `/downloads` routing intact. Recheck authenticated chat and download routes after any protected site deployment. No such deployment is included in this source change.

The owner-approved vector identity is preserved in [`assets/brand/`](../assets/brand/README.md), from the supplied `spockify-logo-kit.zip` with SHA-256 `1701ce908345a76848a07f04ca4569bc88eb3c6eb76840bebd6e3c4a60f23d94`. The four pages use an exact copy of `spockify-on-dark.svg` for navigation and `spockify-app.svg` as the primary vector favicon, with the supplied `favicon.ico` fallback. The README uses the supplied app SVG, and its banner now embeds the approved wordmark path geometry without changing the product illustrations. `spockify-social.png` is an exact copy of the supplied 1024px app tile, used by Open Graph and Twitter summary metadata. The public source's master app icon and extension icon sizes now match the supplied kit; installed IDE and chat branding do not change until separately released or deployed. These compact assets keep the static package below its existing size limit. The public pages use relative logo and icon paths so standalone preview works; the protected package must explicitly bind those bytes to `/ide/`.

The editable SVGs are conceptual architecture diagrams, not application screenshots or benchmark results. Their dashed or explicitly labeled components describe proposed public functionality. The product page's IDE capture is authentic, but it shows an offline editor session only, not a model-backed walkthrough or a verified coding result.

## IDE capture provenance

`site/images/public-ide-synthetic-session.png` (SHA-256 `a279251e678bab698c599ddeda41de3408bd9cc108466fa1378e38c8c593837a`) is a 1440×900 screenshot of the official public [`ide-1.0.21` AppImage](https://github.com/RealTimElito/spockify-oss/releases/tag/ide-1.0.21). The released AppImage asset has SHA-256 `dbac764729197721182930f1a61c9ca5c6c915a9b14cae02af80824b2d345c59`. The AppImage was extracted and run in isolated Xvfb with a fresh HOME/profile and a tiny synthetic `synthetic-project` containing `src/math.ts`, `tests/math.test.ts`, and a README. The screenshot shows the unsigned-in editor and chat panel. No model connection, sign-in or agent run occurred. Reproduce the visible state by opening those synthetic files in that release under an isolated Xvfb session. The PNG has no local path or credential metadata.

These are genuine Chromium captures of the **proposed static source preview**, not the live website or a running coding session:

![Desktop preview of the proposed Spockify homepage](images/public-home-preview-desktop.png)

![Mobile preview of the proposed Spockify homepage](images/public-home-preview-mobile.png)

![Desktop preview of the proposed architecture explorer in the public product page](images/public-explorer-preview-desktop.png)

![Mobile preview of the proposed architecture explorer in the public product page](images/public-explorer-preview-mobile.png)

## Local preview

From the public repository root, run `python3 -m http.server 8760 -d site` and open `http://127.0.0.1:8760/`. The public-site test checks local image references and SVG integrity. Deployment-specific route rewrites such as `/self-host` are not reproduced by this simple local server; open `self-host.html` directly in preview.

No page in this public source should contain credentials, internal hostnames, private evidence, or links to a private development checkout. Never copy a private source tree into this directory for publication.
