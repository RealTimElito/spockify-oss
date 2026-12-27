# Spockify

<img src="assets/brand/spockify-app.svg" alt="Spockify logo" width="72" height="72" />

![Spockify branded banner: Your models. Your infrastructure. Your engineering team.](site/images/spockify-banner.svg)

**Your models. Your infrastructure. Your engineering team.**

Spockify is a local-first AI software development environment with a desktop IDE, terminal agent and chat. The IDE and CLI share the Spockify Harness coding loop; the public Compose setup brings model routing and Ollama together. You choose the endpoint and remain responsible for accepting code changes.

[Get started](#get-started) · [Website](https://spockify.eu/) · [Public source](https://github.com/RealTimElito/spockify-oss) · [Security](SECURITY.md)

## Get Started

1. Install [Spockify for VS Code](https://marketplace.visualstudio.com/items?itemName=GiggleByteAB.spockify) or [Spockify for Open VSX](https://open-vsx.org/extension/spockify/spockify), or use the [CLI guide](packages/spockify-cli/README.md).
2. Connect to your local Ollama, llama.cpp or compatible provider using its root URL and an actual installed model ID. Self-hosted Spockify Compose is an optional integrated chat/completion path.
3. Open a small project, ask for a read-only explanation, then request one change with a test. Review the diff and run the tests before accepting it.

**[First coding session, prerequisites and troubleshooting](docs/GETTING_STARTED.md)** · [Published desktop/CLI packages](https://github.com/RealTimElito/spockify-oss/releases) · [Compose setup](docker/README.md)

For a source CLI build, run `make doctor-cli` then `make build-cli`; invoke `node packages/spockify-cli/dist/index.js --help`. The build does not automatically add `spockify` to PATH. For Compose diagnostics use `make doctor` (`GPU=1` adds a read-only driver query). Fedora 44 GPU operation remains unqualified; do not disable operating-system protections to work around an installation error.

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
