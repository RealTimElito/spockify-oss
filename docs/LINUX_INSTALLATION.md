# Linux installation and diagnostics

For a coding assistant connected to an existing Ollama, llama.cpp or compatible remote provider, install the [VS Code extension](https://marketplace.visualstudio.com/items?itemName=GiggleByteAB.spockify) or [Open VSX extension](https://open-vsx.org/extension/spockify/spockify), then follow [getting started](GETTING_STARTED.md). No local NVIDIA GPU, container runtime or Compose stack is required for this path. Use the actual provider model ID; a successful model-list request does not establish tool-calling quality.

## Optional local chat stack

The source checkout needs Bash, GNU Make, Python 3 and curl, plus a working Docker Engine with Compose v2 or Podman with podman-compose. Fedora packages include `podman` and `podman-compose`; see the [Fedora package record](https://packages.fedoraproject.org/pkgs/podman-compose/podman-compose/). Follow [Docker's distribution installation instructions](https://docs.docker.com/engine/install/) when choosing Docker. The `docker` command supplied by podman-docker is not proof of a running Docker daemon.

```sh
git clone https://github.com/RealTimElito/spockify-oss.git
cd spockify-oss
make doctor
make up
```

`make up` starts local Postgres, SearXNG, Ollama, LiteLLM, the Spockify router and Open WebUI. It copies `.env.example` on first start, keeps existing configuration, and downloads container images and the configured model list. Images unavailable from the registry are built locally, requiring several GiB of RAM and additional build-cache space. Default models use approximately 20 GiB; allow at least 30 GiB free for models and images, with extra space for builds. Sizes vary by upstream versions and quantization. Review each model's separate license before downloading or using it. Spockify's MIT license does not license model weights.

The default UI is `http://localhost:3080`, API `http://localhost:4000/v1`, and router `http://localhost:4100`. New defaults bind to loopback. Existing explicit bind settings are retained. The first UI account becomes administrator. Replace template secrets and review signup/access settings before intentional network exposure. Web search sends queries to external search providers; local inference does not make all optional integrations offline.

Model downloads run in the background. Use `make logs` to inspect progress; the UI being ready does not mean all models are downloaded. The default list is `llama3.2:3b llama3.1:8b codestral`, with local routing aliases created by the puller. It also warms the small CPU routing model. Set `OLLAMA_PULL_MODELS=` explicitly to skip automatic model pulls and warm-up; this alone does not configure a remote provider or make the default chat routes usable. For remote coding inference, the extension/CLI path above is simpler.

For an NVIDIA setup, first use `make doctor-gpu`, then `make gpu`. The requested demonstration variant is:

```sh
make doctor-gpu
make demo-gpu
```

`make demo-gpu` adds the existing authorized security-demo prompt profile to the same stack. It is not required for ordinary coding, and is not an unrestricted mode. `make demo` is its CPU-only equivalent; `make up` is ordinary CPU-capable chat. CPU speed depends on the chosen model and available RAM. No throughput or VRAM-fit guarantee is made.

GPU mode needs a working host driver and compatible container integration. Follow the [NVIDIA Container Toolkit guide](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html) and [CDI documentation](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/cdi-support.html). Docker's overlay uses `gpus: all` (Compose 2.30 or newer); Podman uses its own CDI/device overlay. The launcher checks the selected project Ollama container after GPU startup. Device discovery or `nvidia-smi` success is not a real-model CUDA qualification. Driver, toolkit, CUDA libraries, model and hardware all matter.

Keep SELinux enforcing and the application sandbox enabled. The launcher does not automatically regenerate system CDI files, relabel storage recursively, change security policy, or restart host daemons. Review device/mount denials with an administrator and a narrowly scoped policy. Do not use privileged containers or disable SELinux as generic fixes. Rootless permissions and cgroups v2 still require native qualification on the actual host.

## Configuration and recovery

Use literal `NAME=value` entries in `.env`; spaces may be quoted. The launcher does not execute this file. Shell substitution, backticks and `$` interpolation are rejected; use literal values. Exported environment variables override the file, consistently with Compose. `SPOCKIFY_CONTAINER_ENGINE=docker` or `podman` explicitly chooses a runtime. Repair the selected runtime if `make doctor` reports it unavailable; a healthy alternative runtime does not make that selection work.

Repeated `make up` uses the existing Compose project and data. A failed image/model download may leave reusable cache; retry after resolving the error. `make down` stops the project and retains data; `make up` restarts it. `make clean` asks Compose to remove project containers, retaining data. It does not kill unrelated listeners or remove containers merely because their names begin with `spockify`.

Inspect port conflicts with `ss -ltn` and choose different `SPOCKIFY_CHAT_PORT`, `SPOCKIFY_API_PORT` and `SPOCKIFY_ROUTER_PORT` values. A listener may be your already-running installation. Do not stop unrelated services. A dedicated writable `STORAGE_ROOT` is required; avoid broad ownership/permission changes. Docker and rootless Podman use different storage ownership models, so do not switch runtimes over an existing data directory without a backup and migration plan.

To uninstall, first `make down`. Keep a backup of configuration, chat/database data and models if needed. `make clean CLEAN_DATA=1` is destructive and explicit: it removes Compose-managed volumes and only permits automatic filesystem deletion of this checkout's real `data/spockify` directory. Custom or symlinked storage is refused before destructive Compose cleanup; review it manually. No system-wide image, volume or cache pruning is performed. Extension uninstall and rollback are described in [getting started](GETTING_STARTED.md).

## Read-only doctor and support reports

- `make doctor`: OS/architecture, source prerequisites, selected runtime/Compose connectivity and versions, rootless/cgroups facts where available, environment validity, disk/memory, storage access, and local port listeners.
- `make doctor-cli`: source CLI prerequisites without requiring containers or a GPU.
- `make doctor-gpu`: adds read-only driver and CDI discovery; starts no containers or model workloads.
- `python3 scripts/doctor.py --provider-url http://127.0.0.1:11434`: optional model-catalog probe of an explicitly chosen provider. No credentials are sent; redirects are refused. Auth-required providers need a separate authenticated client test.
- `make doctor-report` (optionally `GPU=1`): writes a new mode-0600 JSON file under `.spockify/reports/`. It uploads nothing. Inspect the file before attaching it to an issue.

The support report contains allowlisted facts and actionable checks. It omits environment values, configuration contents, endpoint addresses, hostnames, user paths, tokens, private keys, authorization headers, model IDs, device UUIDs, prompts and raw command output. Unknown versions are recorded as unknown. Report failure does not alter the host. Runtime queries have bounded timeouts. Port checks are limited to loopback; a remote daemon's bind conflicts must be checked on that host.

## Qualification matrix

Qualification date: 2026-12-27. Labels apply only to the stated scope, not the entire stack.

| Environment | Architecture | Scope | Qualification |
| --- | --- | --- | --- |
| Ubuntu 25.10 | x86_64 | Native CLI build and regression suites | Native verified |
| Fedora 44 official container userspace, Python 3.14 / Make 4.4.1 / Podman Compose 1.6.0 | x86_64 | Installation fixtures, doctor tests, Compose configuration parsing in an isolated namespace | Container verified; host kernel shared |
| Ubuntu CI runner | x86_64 | Automated source and regression checks | See exact PR checks; not GPU qualification |
| Docker / Podman launcher paths | x86_64 | Missing dependencies, repeated start, cleanup and overlay selection using fixture runtimes | Simulated hardware checks / source compatibility verified |
| Fedora 44 native SELinux enforcing, rootless Podman, cgroups v2, NVIDIA | x86_64 | Real startup and model workload | Untested; original incident awaiting reporter evidence |
| Docker Engine + Compose GPU passthrough | x86_64 | Native NVIDIA/CUDA model workload | Untested in this maintenance qualification |
| Ubuntu 24.04 / Debian 12–13 | x86_64 | Native complete Compose startup | Untested in this maintenance qualification |
| Fedora / Ubuntu / Debian | ARM64 | Complete application and GPU stack | Untested; Linux desktop artifacts currently x86_64 |
| Existing remote OpenAI-compatible provider | Any supported editor host | Client protocol fixtures and configuration | Source compatibility verified; actual provider/model quality must be tested separately |
| Experimental desktop GUI container | x86_64 / ARM64 | Display policy and hardware | Known limitation; use the native extension |

The original Fedora 44 report remains **awaiting reporter evidence**. Independently reproduced source defects have been repaired; this does not establish the cause or resolution of that incident. No native GPU pass is inferred from simulated checks, container userspace tests, model-list responses or source review.
