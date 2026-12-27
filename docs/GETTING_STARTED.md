# Your first coding session

Choose an editor extension or the CLI, then connect it to a model provider you control. The Compose chat stack is optional for general OpenAI-compatible chat and coding; its completion worker is required for Spockify Tab/FIM.

## Editor extension

Install **GiggleByteAB.spockify** from [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=GiggleByteAB.spockify), or **spockify.spockify** from [Open VSX](https://open-vsx.org/extension/spockify/spockify). Open a small project folder, then run **Spockify: Sign In** from the Command Palette to open Account settings.

Use API key mode for a compatible provider. Enter its root URL without `/v1`, its API key, and select an actual model served by that endpoint. A local server deliberately configured without authentication can use a non-secret placeholder such as `local-only` in the key field. This does not disable server authentication: a protected server still requires its real key. Do not expose an unauthenticated inference server to the network.

| Provider | Example root | Model selection |
| --- | --- | --- |
| Local Ollama, using its OpenAI-compatible API | `http://127.0.0.1:11434` | Use an installed model ID returned by `/v1/models`. |
| Local llama.cpp server | `http://127.0.0.1:8080` | Use the model alias returned by `/v1/models`. Start and manage the server separately. |
| Spockify Compose / Open WebUI | `http://127.0.0.1:3080` | Use your stack's model list and an Account API key or self-hosted sign-in. |
| Remote compatible server | Your HTTPS endpoint or authorized local tunnel | Use that server's model IDs and authentication. |

Spockify does not install model weights or qualify your hardware through these settings. A provider and model must support the requested chat/tool-call protocol. Tab/FIM requires the Spockify Open WebUI completion path; an arbitrary chat endpoint does not supply it. The separate experimental qualified llama-server client binding is not an automatic model-installation path.

Run **Spockify: Chat**. Start with “Explain the files in this project without changing them.” Then request a small change with a test, inspect the proposed diff, and run the project's own tests. A generated answer is not evidence that the change works.

## CLI from source

Use Git, Make, Bash, Python 3, Node.js 22 LTS and npm. The package minimum is Node.js 18; release builds use 22. From a public checkout:

```bash
git clone https://github.com/RealTimElito/spockify-oss.git
cd spockify-oss
make doctor-cli
make build-cli
node packages/spockify-cli/dist/index.js --help
```

The build installs locked dependencies with lifecycle scripts disabled and builds all shared packages in dependency order. It does not install a global command. Run the compiled entry directly, or optionally run `npm link --prefix packages/spockify-cli` using a user-writable npm prefix.

For a local provider without authentication, use a non-secret placeholder. For a protected provider, set `SPOCKIFY_API_KEY` through your normal secret-management mechanism instead of placing it in shell arguments or shared logs.

```bash
export SPOCKIFY_BASE_URL=http://127.0.0.1:11434
export SPOCKIFY_API_KEY=local-only
node packages/spockify-cli/dist/index.js models
node packages/spockify-cli/dist/index.js --model YOUR_INSTALLED_MODEL --ask "Explain this repository"
```

Replace `YOUR_INSTALLED_MODEL` with an ID from the model list. Run from the project you want to inspect, or pass `--cwd /path/to/project`. Omit `--ask` for a coding session with approval prompts. Keep auto-approval disabled while learning the tool. Device login is for a self-hosted Open WebUI installation with the device routes; it is not required by ordinary compatible providers. A new source installation defaults to local Compose and does not fall back to a hosted account. Explicit and saved provider settings remain respected.

The [published CLI archive](https://github.com/RealTimElito/spockify-oss/releases) is another installation route: extract it and follow its included README. Source improvements are available in installed packages only after a qualified release.

## Before starting Compose or diagnosing GPU setup

Python 3 is required for the diagnostic command. It does not start containers, download models, change permissions or weaken security settings:

```bash
make doctor
make doctor GPU=1       # optional read-only NVIDIA driver query
python3 scripts/doctor.py --json
```

Then follow [the Compose guide](../docker/README.md). Copy `.env.example` to `.env` and choose your own secrets. `make up` starts multiple services and may download models; check disk, RAM and provider requirements first. `make demo-gpu` is an optional authorized security-demo profile, not a prerequisite for coding. Never disable SELinux, AppArmor or the editor sandbox to make installation pass.

For an error report, record the exact failing command, exit status, OS version, runtime/Compose versions, and the diagnostic output. Review logs before sharing; omit secrets, account data, private paths and unrelated service information. **Fedora 44 `make demo-gpu` remains unresolved without the original failure and native reproduction.**

## Troubleshooting and recovery

| Symptom | Next step |
| --- | --- |
| Connection refused | Check the configured root URL and whether your provider is running. Spockify does not start an external provider for you. |
| 401/403 | Use the destination server's key. Do not substitute an unrelated account or a server-admin master key. |
| 404 or HTML instead of model JSON | Check the provider root and API compatibility. Remove a trailing `/v1` from Spockify's base setting. |
| Model not found | Select an ID from the live model list; `spockify-auto` exists only on stacks that define it. |
| Tool-call errors | Confirm the model/server supports the offered tool schema; preserve the error and request context with secrets removed. |
| Context pressure | The CLI's remaining-context display is a planning estimate, not a server measurement. Set `SPOCKIFY_CONTEXT_WINDOW` to your server's actual configured limit when known. Compaction preserves retained tool rounds and can exceed its soft target rather than silently dropping results. |
| Provider interruption | Cancel the active turn, restore the provider, inspect completed edits, then retry. An interrupted tool may already have changed files; do not assume automatic rollback. |

Ctrl+C cancels CLI work; use the editor's Stop control for a running editor response. History persistence differs by surface: an editor conversation is not a shared CLI session or a guaranteed crash-recovery checkpoint. Commit or back up accepted work independently. Neither source inspection nor a loopback fixture qualifies inference speed, model coding quality or GPU behavior.

## Upgrade, rollback and uninstall

Update through the same marketplace identity. For offline installation or rollback, retain a known-good VSIX from [GitHub Releases](https://github.com/RealTimElito/spockify-oss/releases), choose **Extensions: Install from VSIX**, and reload. If rolling back, pause automatic extension updates until ready to upgrade again. Back up settings and project work first; package rollback does not revert generated edits or guarantee older versions can read newer stored state.

Uninstall an extension through the editor's Extensions view. Remove any saved API key through Account/sign-out before removing the extension if you no longer need it. For a linked source CLI, `npm unlink -g @spockify/cli` removes the command; `spockify logout` removes saved device credentials but does not unset shell environment keys. Keep configuration/history until you explicitly decide to remove it. Compose `down` keeps data; do not use data-wipe options as an uninstall shortcut.

For the optional Compose stack, diagnostics, sanitized support reports and qualification labels, see [Linux installation](LINUX_INSTALLATION.md).
