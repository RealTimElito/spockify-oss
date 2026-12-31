# Spockify Studio presentation engine (development)

This package renders a **versioned, validated JSON specification** into a native editable PPTX. It also asks LibreOffice Impress to render the exported file, writes a PDF and slide PNGs, and inspects the OOXML package for native text, shapes, charts, notes, a master and an embedded chart workbook.

## Build the example

From this directory:

```bash
npm ci --ignore-scripts
npm test
npm run build:example
```

For a chosen output location:

```bash
node src/cli.mjs build examples/secure-ai-roadmap.json /absolute/output/directory
```

The output contains the PPTX, PDF, PNGs, contact sheet, specification, copied assets and SHA-256 manifest. The sample is an **illustrative editorial fixture** with fictional chart numbers. It demonstrates the production path and native objects; it is **not** evidence of model-generated narrative planning, source research or qualified visual-model review.

## Natural-language generation

Studio now has an experimental model-backed path. The model creates a narrative and slide plan from a new brief; a layout compiler turns that plan into a validated specification with native PowerPoint objects. It includes image-led and case-study layouts, with ordinary slide text kept editable. A separate editorial call reviews the plan, and a vision-capable model receives each actual rendered slide PNG. Serious findings can trigger one bounded correction and rebuild. Every pass, provider receipt, specification, rendered slide and acceptance result is saved under a versioned project directory. A missing provider or unsuccessful review is recorded as partial or failed; it is never reported as a successful review.

On an isolated local Ollama installation with a vision-capable model:

```bash
node src/cli.mjs create "Create a 6-slide technical presentation for engineers about a fictional event service. Include architecture and a risk table." /absolute/studio-project
node src/cli.mjs revise /absolute/studio-project "Make the recommendation more concise"
node src/cli.mjs retry /absolute/studio-project
node src/cli.mjs rebuild /absolute/studio-project
```

The Spockify CLI also exposes `spockify studio create "brief" --output /absolute/studio-project`, `revise`, `retry` and `rebuild`. The fullscreen TUI exposes `/studio <brief>`, `/studio revise <request>`, `/studio rebuild`, `/studio open PATH` and `/studio status`. Configure your own OpenAI-compatible endpoint and model, or use `--transport ollama --base-url http://127.0.0.1:11434 --model <installed-model>` for a local Ollama installation. The default vision reviewer is local `qwen3.5:2b` through Ollama; install that model or set `--vision-model` and its endpoint. The source package does not deploy a Studio service automatically.

Image generation is opt-in through a configured `/v1/images/generations` interface using `--image-model` and, if needed, `--image-base-url`. When the plan calls for a picture, Studio selects a portrait cover, square editorial or wide full-bleed request and asks the image model to leave space for native editable slide text. It records the subject, chosen kind, style, requested and returned dimensions, provider, prompt and image hash; an unchanged image request can reuse the saved asset in a revision. Native diagrams, charts and tables remain separate PowerPoint objects. Without a configured provider, requested image slides are disclosed as incomplete. The adapter has a local provider test double, but no real Studio image inference has yet been qualified. Studio does not start an image service by default.

## Specification contract

`schemaVersion: 1` is currently fixed to 16:9 slides. It supports text, PowerPoint shapes, native charts with embedded data, native tables, editable node/connector diagrams and embedded PNG/JPEG/SVG assets. Slide/object IDs are stable and unique within their scope. Coordinates are absolute inches. All content is validated before export; image paths must remain inside the specification directory. The renderer never executes code from the specification.

The natural-language path is under qualification. A NASA-sourced research brief generated two native editable charts and a table using values supplied in the brief, but automatic research beyond supplied sources remains open. Microsoft PowerPoint compatibility and production user isolation remain open. The local vision reviewer has not passed independent quality qualification.

## Optional Studio job service and OpenWebUI bridge

`src/server.mjs` exposes an owner-bound, token-protected asynchronous job API for creation, revision, status and PPTX/PDF downloads. Start it only in an isolated environment with `SPOCKIFY_STUDIO_DATA_DIR`, `SPOCKIFY_STUDIO_SERVICE_TOKEN`, `SPOCKIFY_STUDIO_BASE_URL`, `SPOCKIFY_STUDIO_MODEL` and the model credentials configured. `SPOCKIFY_STUDIO_BIND` defaults to loopback and `SPOCKIFY_STUDIO_PORT` defaults to `8704`. It reuses the same `runStudio` workflow; no second presentation runtime exists. The local service test creates a deck and checks owner isolation and PPTX download.

OpenWebUI source includes an authenticated `/api/v1/studio` proxy and ordinary-chat `create_presentation`/`revise_presentation` tools, gated on `SPOCKIFY_STUDIO_URL` and `SPOCKIFY_STUDIO_SERVICE_TOKEN`. This bridge has passed Python syntax checks but has not been built into or deployed to the live OpenWebUI image. Do not describe the web chat workflow as live until the worker and bridge pass integrated authentication, delivery and UX qualification.

## Runtime

Node.js 22, PptxGenJS 4.0.1, JSZip 3.10.1 and LibreOffice Impress 25.8.7.3 are the versions used for local qualification. `pdftoppm`, `pdfinfo` and ImageMagick are needed for slide images and the contact sheet. Rendering runs locally on CPU. The source package does not install or deploy a production service.
