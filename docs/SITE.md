# Public website source

`site/` is the public, editable source for Spockify's static marketing pages. `site/index.html` is the proposed apex homepage; `site/styles.css` is the shared stylesheet; `site/images/*.svg` contains editable architecture illustrations. The other existing pages are `site/product.html`, `site/self-host.html`, and `site/roadmap.html`.

The live website currently serves `/` as the static homepage, `/chat` as the authenticated web application, `/ide` as the IDE/download area, and `/self-host`, `/product`, and `/roadmap` as static pages. Public source merging alone does **not** update those live routes. A separately reviewed static package and protected deployment are required. Asset URLs used by a deployed homepage must be included in that package; deploying HTML without its `images/` assets would break the diagrams.

The editable SVGs are conceptual architecture diagrams, not application screenshots or benchmark results. Their dashed or explicitly labeled components describe proposed public functionality. An authentic IDE screenshot is still needed before the site can show an IDE walkthrough.

These are genuine Chromium captures of the **proposed static source preview**, not the live website or a running coding session:

![Desktop preview of the proposed Spockify homepage](images/public-home-preview-desktop.png)

![Mobile preview of the proposed Spockify homepage](images/public-home-preview-mobile.png)

## Local preview

From the public repository root, run `python3 -m http.server 8760 -d site` and open `http://127.0.0.1:8760/`. The public-site test checks local image references and SVG integrity. Deployment-specific route rewrites such as `/self-host` are not reproduced by this simple local server; open `self-host.html` directly in preview.

No page in this public source should contain credentials, internal hostnames, private evidence, or links to a private development checkout. Never copy a private source tree into this directory for publication.
