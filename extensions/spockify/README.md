# Spockify

Self-hosted coding stack for open-weight models. One kernel. Your GPUs.

Chat, Tab completions, Ctrl+K, Composer, and Agents in VS Code / VSCodium / Spockify IDE — pointed at **your** server. There is no hosted Spockify.eu account picker in this extension.

Source: [github.com/RealTimElito/spockify-oss](https://github.com/RealTimElito/spockify-oss)

## Connect your provider

### 1. Choose an installation and provider

Install `GiggleByteAB.spockify` from [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=GiggleByteAB.spockify), or `spockify.spockify` from [Open VSX](https://open-vsx.org/extension/spockify/spockify). Open a project folder.

Use an existing local Ollama (`http://127.0.0.1:11434`), llama.cpp (`http://127.0.0.1:8080`) or other OpenAI-compatible server. Select a model actually returned by that server. Spockify does not download model weights or start those servers for you.

Alternatively, follow [the Compose setup](https://github.com/RealTimElito/spockify-oss/blob/main/docker/README.md) for integrated chat and Tab/FIM. Its first account is admin; create an API key in Settings → Account. Compose is optional for compatible chat/coding providers.

### 2. Connect the extension

1. Install this extension.
2. Open **Spockify Settings → Account** (status bar chip, or Command Palette → **Spockify: Sign In**).
3. Choose one:

| Mode | What you enter |
|------|----------------|
| **Self-hosted Spockify** | Base URL `http://127.0.0.1:3080` + email + password |
| **API key** | Provider root URL + its API key |

Do **not** put `/v1` in the base URL. The extension appends it. Do **not** use the router port `:4100` if you want Tab completions — those need Open WebUI on `:3080`.

A server deliberately configured without authentication can use a non-secret `local-only` placeholder in the key field. A protected server still requires its real key. Use a loopback endpoint or authorized tunnel; do not expose an unauthenticated server.

### 3. Chat

Command Palette → **Spockify: Chat**, or open the Chat side bar. Pick a model that exists on your stack (default `spockify-auto` if your compose exposes it).

## Other APIs / remote boxes

This client speaks OpenAI-compatible HTTP (`/v1/chat/completions`, `/v1/models`) with a Bearer key.

- **Another machine’s Spockify** — set Base URL to `http://<host>:3080` (or your reverse-proxy product root) and sign in with email/password or an `sk-` key.
- **LiteLLM / OpenAI-compatible proxy** — **API key** mode with that server’s root (no `/v1` suffix) and its virtual key. Chat works; Tab/FIM and Spockify-only tools need a full Spockify Open WebUI stack.

## What you get

- **Chat** — streaming, thinking levels, `@file` / `@codebase` / `@web`
- **Tab** — FIM completions when your Open WebUI exposes a completion worker
- **Ctrl+K** — in-place edits
- **Composer / Agents** — multi-step coding on the same harness as the Spockify CLI
- **Themes** — Spockify Dark / Light

## Useful settings

| Setting | Default | Notes |
|---------|---------|--------|
| `spockify.baseUrl` | `http://127.0.0.1:3080` | Product root, not `/v1` |
| `spockify.defaultModel` | `spockify-auto` | Must exist on your server |
| `spockify.chat.thinking` | High | Off → Low → Medium → High → Heavy |

## Recovery and limitations

Cancel a running response using Stop. Inspect partial edits before retrying after an interruption. Update through the same marketplace identity; keep a known-good VSIX and back up settings for rollback. Model/tool compatibility depends on the server. Fixture acceptance is not model-quality or GPU qualification; Fedora 44 GPU remains unqualified.

See [the first-session guide](https://github.com/RealTimElito/spockify-oss/blob/main/docs/GETTING_STARTED.md) for troubleshooting, context estimates, upgrades and uninstall.

## Docs & downloads

- Get Started (chat, IDE AppImage/deb, CLI): [spockify-oss README](https://github.com/RealTimElito/spockify-oss#get-started)
- Desktop IDE builds: follow the OSS README / release assets on that repo

## Privacy

API keys stay in VS Code Secret Storage. Model requests go to the base URL you configure. Optional web/MCP/tool integrations can make their own requests; inspect permissions and enabled integrations.

## License

MIT — [spockify-oss](https://github.com/RealTimElito/spockify-oss).
