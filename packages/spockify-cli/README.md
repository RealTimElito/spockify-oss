# Spockify CLI

A local-first coding agent using the same public Harness as the editor extension. Choose your provider, inspect changes and run your project's tests.

## Install and connect

From the public repository root, use Node.js 22 LTS, npm, Make and Bash:

```bash
make doctor-cli
make build-cli
node packages/spockify-cli/dist/index.js --help
```

The locked build includes MCP, the IDE client, Harness and Harness Host before the CLI. Run the compiled entry directly, or optionally use `npm link --prefix packages/spockify-cli` with a user-writable npm prefix to add `spockify` to PATH. No hosted account is required for a user-managed compatible provider.

```bash
export SPOCKIFY_BASE_URL=http://127.0.0.1:11434
export SPOCKIFY_API_KEY=local-only  # non-secret placeholder ONLY for a server without auth
node packages/spockify-cli/dist/index.js models
node packages/spockify-cli/dist/index.js --model YOUR_INSTALLED_MODEL --ask "Explain this repository"
```

Use your actual provider key if authentication is enabled. Set the base to the provider root, without `/v1`. Choose a model returned by `models`, not a presumed default alias. Ollama and llama.cpp use their OpenAI-compatible paths. Self-hosted Open WebUI has a separate route and optional device login: `spockify login --base-url http://127.0.0.1:3080`.

A new source installation defaults to local Compose, not a hosted account. Explicit URL/environment settings and saved provider choices are retained. Credentials live under `$XDG_CONFIG_HOME/spockify` or `~/.config/spockify`; `logout` clears saved device credentials, not environment variables.

## Coding workflow

- `--ask` or `--mode plan` restricts the session to read-only tools.
- `--cwd /path/to/project` selects the workspace.
- A plain prompt or interactive REPL supports coding with approval prompts.
- `--tui` opens the terminal UI; `--model` selects the model and `--max-turns` bounds the loop.
- Ctrl+C cancels work. Inspect partial edits before retrying; cancellation does not roll back completed tools.
- Context remaining is a planning estimate. Set `SPOCKIFY_CONTEXT_WINDOW` to your provider's configured limit when known.

Start with a small task, keep auto-approval disabled, inspect the diff and run tests. Model output alone is not verification. General coding sessions are not guaranteed crash-recovery checkpoints; preserve accepted work using version control. Specialized evaluation commands in `--help` are separate workflows and are not onboarding prerequisites.

See [the first-session guide](../../docs/GETTING_STARTED.md) for provider examples, diagnostics, upgrade/uninstall and current limitations. Published archives include their own launcher instructions; source repairs require a subsequent qualified release to reach installed packages.

## License

MIT for original Spockify code; retain applicable dependency notices in distributed packages.

One-shot coding exit codes: `0` for a terminal answer (which may still be unverified), `1` for failure or unavailable required input, `2` for blocked/exhausted execution, and `130` for cancellation. A zero exit code alone is not proof that generated code is correct. Piped stdin cannot answer a later question after EOF; rerun interactively when input is required.
