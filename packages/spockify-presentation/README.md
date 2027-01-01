# Spockify Studio presentation engine (development)

This package renders a **versioned, validated JSON specification** into a native editable PPTX. It also asks LibreOffice Impress to render the exported file, writes a PDF and slide PNGs, and inspects the OOXML package for native text, shapes, charts, notes, a master and an embedded chart workbook.

## Build the example

From this directory:

```bash
npm ci --ignore-scripts
npm test
npm run build:example
```

The output is `/home/tim/development/spockify/artifacts/studio/secure-ai-roadmap/` on the managed Spock development host. For another location:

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

The Spockify CLI also exposes `spockify studio create "brief"` with an automatic saved project directory; `--output /absolute/studio-project` chooses a different one. `revise`, `retry` and `rebuild` take the saved project path. Repeat `--source-file FILE` to include TXT, MD, CSV or text-based PDF inputs as bounded, hash-verified reference material; the original inputs and extracted text remain in the project. `--cover-image FILE` imports one PNG/JPEG and places it on the first suitable cover, photo or editorial slide beside native editable text. The original image and its hash remain in the project; a later revision can provide a replacement. The fullscreen TUI exposes `/studio <brief>`, `/studio source PATH`, `/studio image PATH`, `/studio revise <request>`, `/studio rebuild`, `/studio open PATH` and `/studio status`. It uses the CLI's existing host discovery and device key; the default planning model is `gpt-oss-20b` through the selected Spockify OpenAI-compatible endpoint. The default vision reviewer is local `qwen3.5:2b` through Ollama. Override with `--model`, `--vision-model`, `--base-url`, or `--transport ollama` as appropriate. A copied-package CLI install generated a document-backed deck with a supplied cover image in an isolated prefix; the production main CLI remains unchanged.

For the authenticated Studio job service, `SPOCKIFY_STUDIO_MODEL_TIMEOUT_MS` sets each model request deadline (default 180000 ms; allowed 1–900000) and `SPOCKIFY_STUDIO_MODEL_MAX_ATTEMPTS` bounds transient retries (default 3; allowed 1–5). Queue responses, upstream timeouts, service failures and transport errors retry the same stage with recorded progress. Authorization and invalid responses fail immediately. A failed or cancelled job can be retried under a new version while retaining its brief, completed stage checkpoints and earlier artifacts. These settings affect Studio requests only and do not alter model residency or GPU allocation.

Image generation is opt-in through the existing authenticated `/v1/images/generations` interface using `--image-model` and, if needed, `--image-base-url`. When the plan calls for a picture, Studio selects a portrait cover, square editorial or wide full-bleed request and asks the image model to leave space for native editable slide text. It records the subject, chosen kind, style, requested and returned dimensions, provider, prompt and image hash; an unchanged image request can reuse the saved asset in a revision. Native diagrams, charts and tables remain separate PowerPoint objects. Without an authorized image provider, requested image slides are disclosed as incomplete. A real lab-twin FLUX image request produced an original PNG that was embedded beside editable text in a Swedish qualification deck; see the retained image receipt and deck manifest in the Studio evidence. This does not qualify every image provider or the visual reviewer. Studio does not wake or reallocate a protected GPU by default.

## Specification contract

`schemaVersion: 1` is currently fixed to 16:9 slides. It supports text, PowerPoint shapes, native charts with embedded data, native tables, editable node/connector diagrams and embedded PNG/JPEG/SVG assets. Slide/object IDs are stable and unique within their scope. Coordinates are absolute inches. All content is validated before export; image paths must remain inside the specification directory. The renderer never executes code from the specification.

The natural-language path is under qualification. A NASA-sourced research brief generated two native editable charts and a table using values supplied in the brief, but automatic research beyond supplied sources remains open. Microsoft PowerPoint compatibility and production user isolation remain open. The local vision reviewer has not passed independent quality qualification.

## Optional Studio job service and OpenWebUI bridge

`src/server.mjs` exposes an owner-bound, token-protected asynchronous job API for creation, revision, status and PPTX/PDF downloads. Download links pin a saved version with `?version=N`; the status response lists recent versions and the latest one with completed files, so an earlier deck remains retrievable after a new or failed revision. Start the worker only in an isolated environment with `SPOCKIFY_STUDIO_DATA_DIR`, `SPOCKIFY_STUDIO_SERVICE_TOKEN`, `SPOCKIFY_STUDIO_BASE_URL`, `SPOCKIFY_STUDIO_MODEL` and the model credentials configured. `SPOCKIFY_STUDIO_BIND` defaults to loopback and `SPOCKIFY_STUDIO_PORT` defaults to `8704`. It reuses the same `runStudio` workflow; no second presentation runtime exists. The local service test checks owner isolation, attached-source preservation, pinned versions and actual PPTX download.

OpenWebUI source includes an authenticated `/api/v1/studio` proxy and ordinary-chat `create_presentation`, `revise_presentation` and `get_presentation` tools, gated on `SPOCKIFY_STUDIO_URL` and `SPOCKIFY_STUDIO_SERVICE_TOKEN`. The chat tools copy the current user's attached TXT, MD, CSV and text PDF originals, plus one PNG/JPEG cover image, through the owner-bound proxy into the Studio project's hash-verified input store. Creation and revision return a project ID and pinned links immediately; the links become downloadable after the asynchronous job finishes, and the status tool reports completion. An isolated browser run produced a real partial deck and verified authenticated PPTX/PDF downloads. The live OpenWebUI image has not been updated, and the ordinary conversation still needs a complete create/revise/link qualification.

For a replacement authorized OpenAI-compatible provider, configure `SPOCKIFY_STUDIO_TRANSPORT=openai`, `SPOCKIFY_STUDIO_BASE_URL` as the provider origin (without a trailing `/v1`), `SPOCKIFY_STUDIO_MODEL`, and `SPOCKIFY_STUDIO_MODEL_KEY`. Configure the OpenWebUI backend's `OPENAI_API_BASE_URL` with the provider's `/v1` path and `OPENAI_API_KEY` separately. Use the same `SPOCKIFY_STUDIO_URL` and service token on the worker and backend; keep the worker on loopback or a private network. The vision reviewer needs its own authorized `SPOCKIFY_STUDIO_VISION_*` provider and independent fixture qualification before acceptance can be marked complete.

## Runtime

Node.js 22, PptxGenJS 4.0.1, JSZip 3.10.1 and LibreOffice Impress 25.8.7.3 are the versions used for local qualification. `pdftoppm`, `pdfinfo` and ImageMagick are needed for slide images and the contact sheet. Model inference used the existing Spockify `gpt-oss-20b` route; rendering ran locally on CPU. The output is not installed or deployed to Spockify production.
