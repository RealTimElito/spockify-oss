# Spockify

<img src="assets/spockify-icon.png" alt="Spockify hand-and-brain logo" width="72" height="72" />

![Spockify branded banner: Your models. Your infrastructure. Your engineering team.](site/images/spockify-banner.svg)

**Your models. Your infrastructure. Your engineering team.**

Spockify is a local-first AI software development environment with a desktop IDE, terminal agent and chat. The IDE and CLI share the Spockify Harness coding loop; the public Compose setup brings model routing and Ollama together. You choose the endpoint and remain responsible for accepting code changes.

[Get started](#get-started) · [Website](https://spockify.eu/) · [Public source](https://github.com/RealTimElito/spockify-oss) · [Security](SECURITY.md)

![Actual Spockify IDE window with a synthetic-project TypeScript file and unsigned-in chat panel](site/images/public-ide-synthetic-session.png)

*Genuine public `ide-1.0.21` application capture in an isolated offline synthetic project. No sign-in, model call, or agent result is shown. [Capture provenance](docs/SITE.md#ide-capture-provenance).*

![Public Spockify architecture showing IDE and CLI on the shared coding harness, chat on a separate router, model-provider interfaces, local inference, and planned optional Engineering Director](site/images/spockify-ecosystem.svg)

The solid components above describe public source. The dashed Engineering Director path is a **planned optional public service**; it is not included in this repository's current installation. Spockify's interactive coding path does not require it.

[Explore each component and its boundaries](site/product.html#architecture). The source diagrams below distinguish the IDE's local index from CLI workspace tools and keep generated proposals separate from verification.

![Public repository-context paths: IDE local index with ignore filters and separate bounded CLI Harness reads and searches](site/images/repository-context.svg)

![Verification boundary from an unverified model proposal through bounded coding changes, tests, acceptance and separate review](site/images/verification-boundary.svg)

## How coding work is handled

The model can propose a change, while the shared harness performs bounded repository operations. Tests, acceptance and review remain separate from generation; an agent response alone is not a verified result.

![Coding-agent flow from request through repository context, unverified model proposal, harness tools, tests, and separate review](site/images/coding-agent-lifecycle.svg)

Coding quality depends on model × harness × task slice. The available bounded diagnostic is **0/1** on one non-blinded Python task, so this README makes no general success-rate or competitive claim. See [the maintenance candidate's evaluation note](docs/MAINTENANCE_RELEASE_CANDIDATE_2026-12-20.md) for its limits.

## Run models where you choose

![Local inference path from IDE, CLI or chat through a provider interface to a user-managed compatible endpoint and hardware](site/images/local-inference.svg)

The self-hosted example uses Ollama. A configured compatible provider is optional; there is no paid cloud dependency by default. Hardware and model support depend on the selected deployment profile. [Compose instructions](docker/README.md) and [deployment profiles](docs/DEPLOY_PROFILES.md) document the available paths.

![Public Compose profiles: default local Workstation path, explicit fail-closed Production profile, and shared SaaS outside scope](site/images/deployment-profiles.svg)

Workstation Compose is the default local path. Selecting the production profile invokes additional fail-closed prerequisites; the [readiness tracker](docs/PRODUCTION_READINESS.md) retains its separate partial and red gates. The diagram does not certify a production deployment.

## Public status

- **Available in public source:** Compose chat stack, CLI, desktop IDE packaging and extension integration, and the shared coding harness. The [IDE container guide](docker/ide/README.md) and [product page](site/product.html) describe their public paths.
- **Proposed public option:** Engineering Director as an independently installable, disabled-by-default service. Its private implementation is not public product availability.
- **Separate product:** OpenTest follows its own standalone distribution path. The public pre-alpha under `packages/opentest` is not a claim that private OpenTest V3 is published here.
- **Current release:** consult [GitHub Releases](https://github.com/RealTimElito/spockify-oss/releases) for published artifacts; source changes and this website proposal are not deployment or release claims.

![Current public IDE and CLI coding path contrasted with a dashed future optional Engineering Director package and proposed review gates](site/images/planned-director.svg)

Director is a **planned**, independently qualified public option, disabled by default if released. Its diagram is a target boundary, not an installed service or an active work mode. The seven architecture diagrams on this page separate implemented public source, documented profiles, verification gates and proposed components; the banner is branding and the IDE capture is an offline synthetic session.

[Website source](site/) · [Site deployment notes](docs/SITE.md) · [Roadmap](site/roadmap.html) · [Contribution and security policy](SECURITY.md)

## Get Started

Local compose, desktop IDE, and CLI. Workstation first.

### 1. Chat (Docker Compose)

Ubuntu / Fedora:

```bash
cp .env.example .env    # change secrets
make up                 # GHCR pull, no local Vite; or ./docker/run.sh
```

Uses Podman if compose works, else Docker (only if the daemon is up). Fedora: `sudo dnf install -y podman podman-compose` and `systemctl --user enable --now podman.socket`. `./docker/run.sh` uses `podman-compose` (not hyphenated `docker-compose`) and chowns Postgres data for rootless UID 70. Force Docker with `SPOCKIFY_CONTAINER_ENGINE=docker`.

Open http://localhost:3080 — first account is admin.

GPU: `make gpu` or `./docker/run.sh --gpu` (Docker: `gpus=all`; Fedora Podman: `/dev/nvidia*` unless CDI verifies). `run.sh` verifies `nvidia-smi` inside ollama after up.

Authorized security demo (scoped pentest/AD/hardening with permission — **not** unfiltered/jailbreak): `make demo-gpu` or `./docker/run.sh --gpu --demo security`.

`make clean` stops compose leftovers (frees ports 3080/4000/4100); `make clean CLEAN_DATA=1` or `./docker/clean.sh --data` also wipes local data. Does not touch k8s/PVCs.

Details: [docker/README.md](docker/README.md) (**Use with spockify-auto** vs **Use as UI default** under **Adding models**). Fedora: do not `--build` Open WebUI; `make up` pulls GHCR.

### 2. Spockify IDE

Desktop IDE in a container. Fedora: prefer this or Distrobox, not a host AppImage.

```bash
./docker/ide/run.sh --build   # first time: downloads the published AppImage
make ide                      # ./docker/ide/run.sh
```

`--build` fetches the AppImage from https://spockify.eu/downloads/ unless you drop one in `docker/ide/payload/`. Needs a graphical session.

Details: [docker/ide/README.md](docker/ide/README.md). Linux packaging: `make release`.

### 3. CLI

```bash
make build-cli
spockify login          # browser approve → virtual key
```

See [packages/spockify-cli/README.md](packages/spockify-cli/README.md).

### Later hosts

Compose above is the workstation path. Do not point SWE or canary at this chat stack.

Production profile (single-tenant compose, not managed hosting): set
`SPOCKIFY_PRODUCTION=1`, loopback binds, `ENABLE_SIGNUP=false`,
`SPOCKIFY_ISOLATED_RUNNER=bwrap` (or `podman`), and digest-pin images with
`./docker/record-image-digests.sh`. Rehearse restore with
`./docker/restore-drill.sh --synthetic` (throwaway Postgres, not the live
compose volume). Details: [docs/RUNBOOKS.md](docs/RUNBOOKS.md).
Gate tracker: [docs/PRODUCTION_READINESS.md](docs/PRODUCTION_READINESS.md).
Vulnerability reports: [SECURITY.md](SECURITY.md) (not a legal sign-off; G7 stays Partial).

## Explore the source

| Area | Public source | What it contains |
| --- | --- | --- |
| Coding loop | [Spockify Harness](packages/spockify-harness/) | Repository tools, bounded sessions and client contract |
| Terminal | [Spockify CLI](packages/spockify-cli/) | Command-line coding client |
| Desktop integration | [Spockify extension](extensions/spockify/) · [IDE container guide](docker/ide/README.md) | Editor integration and desktop packaging path |
| Web chat | [Open WebUI integration](services/openwebui/README.md) · [router](services/router/) | Web conversation and model routing |
| Self-hosting | [Docker guide](docker/README.md) · [deployment profiles](docs/DEPLOY_PROFILES.md) | Compose setup, prerequisites and operational limits |
| Evaluation | [Harness evaluations](evaluations/) | Reproducible task and acceptance evidence, with limitations |
| OpenTest pre-alpha | [OpenTest package](packages/opentest/) | Separate early public package; not the private V3 product |

For responsible disclosure, see [SECURITY.md](SECURITY.md). For contributions involving generated code or commits, follow [AI Git attribution](docs/AI_GIT_ATTRIBUTION.md). Public changes go through ordinary review; publication of previously private components and production deployment require their own applicable approvals.
