# Public website source

`site/` is the public, editable source for Spockify's static marketing pages. `site/index.html` is the proposed apex homepage; `site/styles.css` is the shared stylesheet; `site/images/*.svg` contains editable architecture illustrations. The other existing pages are `site/product.html`, `site/self-host.html`, and `site/roadmap.html`.

The product page has a progressively enhanced architecture explorer. Its component descriptions are native HTML `details` elements that remain usable without JavaScript. The map opens and focuses the selected explanation when scripting is available. The five SVG diagrams are editable public-source illustrations, with current and proposed components labeled separately.

The live website currently serves `/` as the static homepage, `/chat` as the authenticated web application, `/ide` as the IDE/download area, and `/self-host`, `/product`, and `/roadmap` as static pages. Public source merging alone does **not** update those live routes. A separately reviewed static package and protected deployment are required. Asset URLs used by a deployed homepage must be included in that package; deploying HTML without its `images/` assets would break the diagrams.

The protected site binding serves the apex from `home.html`, `/product` from `product.html`, and static files under `/ide/`. The public `site/index.html` therefore maps to `home.html` for a deployment package, while `site/product.html` maps to `product.html`. The protected ConfigMap currently uses flat file keys and its `styles.css` belongs to the IDE page. A reviewed deployment package must add separate flat keys for the five SVGs, `architecture.js`, and a separate public stylesheet (for example `public.css`); rewrite the homepage and product-page asset references to `/ide/<key>`. Copying public relative paths unchanged would send apex `/images/*`, `/architecture.js`, and `/styles.css` to unrelated routes. Keep `/chat`, `/api`, `/ws`, `/_app`, `/static`, `/oauth`, and `/downloads` routing intact. Recheck authenticated chat and download routes after any protected site deployment. No such deployment is included in this source change.

The editable SVGs are conceptual architecture diagrams, not application screenshots or benchmark results. Their dashed or explicitly labeled components describe proposed public functionality. An authentic IDE screenshot is still needed before the site can show an IDE walkthrough.

These are genuine Chromium captures of the **proposed static source preview**, not the live website or a running coding session:

![Desktop preview of the proposed Spockify homepage](images/public-home-preview-desktop.png)

![Mobile preview of the proposed Spockify homepage](images/public-home-preview-mobile.png)

![Desktop preview of the proposed architecture explorer in the public product page](images/public-explorer-preview-desktop.png)

![Mobile preview of the proposed architecture explorer in the public product page](images/public-explorer-preview-mobile.png)

## Local preview

From the public repository root, run `python3 -m http.server 8760 -d site` and open `http://127.0.0.1:8760/`. The public-site test checks local image references and SVG integrity. Deployment-specific route rewrites such as `/self-host` are not reproduced by this simple local server; open `self-host.html` directly in preview.

No page in this public source should contain credentials, internal hostnames, private evidence, or links to a private development checkout. Never copy a private source tree into this directory for publication.
