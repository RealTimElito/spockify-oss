#!/usr/bin/env node
import { exitAfterOutput } from './exit';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { deviceLogin } from './auth';
import {
  clearCredentials,
  DEFAULT_BASE_URL,
  loadCredentials,
  resolveApiKey,
  saveCredentials,
  webUiBaseForLogin,
  liteLlmBaseForApi,
} from './config';
import {
  discoverBaseUrl,
  fetchStackModels,
} from './discover';
import { runRepl } from './repl';
import { runTui } from './tui';
import { runLabAgents } from './labAgents';
import { runLabRepl } from './labRepl';
import { runPentestEval } from './pentestEval/cmd';
import { printBenchHelp, runBench } from './bench';
import { runHarnessCli } from './harness/cmd';
import { runModelCmd } from './modelCmd';
import type { AgentMode } from './agent/types';
import { ansi } from './ui';
import { readActiveHarnessId } from '@spockify/harness-host';
import { isLabCatalogId } from '@spockify/harness';
import { assertCliPackages } from './harnessContract';
import { resolveModelId } from './models';
import { resolveLabPinTarget } from './labPin';
import {
  isThinkingMode,
  normalizeThinkingMode,
  type ThinkingMode,
} from './thinking';

function printHelp(): void {
  console.log(`Spockify CLI — local-first coding agent

Usage:
  spockify                  Interactive agent REPL
  spockify agent            Same (OpenCode-shaped entry)
  spockify agent --mode plan|build
  spockify --tui            Fullscreen TUI (mouse + settings)
  spockify tui              Same as --tui
  spockify "fix the bug"  One-shot prompt
  spockify lab              Interactive lab mode (closed-loop REPL)
  spockify lab "…"          One-shot lab closed-loop (orch + parallel exec)
  spockify lab models       Show lab dual-role mapping / live aliases
  spockify bench dry-run    Probe LiteLLM (coding eval harness)
  spockify bench smoke      One coding completion
  spockify bench swe        SWE-bench Lite wrapper (see docs/BENCH.md)
  spockify bench route      Offline route-pack regret vs always-20b
  spockify harness list     List ~/.spockify/harnesses (default: spockify)
  spockify harness test [id] Run three fixtures; card includes harness id
  spockify harness use <id> Set active harness (missing → fall back to spockify)
  spockify studio create "brief"  Generate editable PPTX + PDF in a saved project
  spockify studio create "brief" --output <project-dir>  Choose the project directory
  spockify studio create "brief" --source-file FILE  Include TXT, MD, CSV or text PDF
  spockify studio create "brief" --cover-image FILE  Use a supplied PNG/JPEG on the cover
  spockify studio revise <project-dir> "request"  Revise a saved Studio project
  spockify studio retry <project-dir>  Retry a failed Studio generation as a new version
  spockify studio rebuild <project-dir>  Rebuild saved plan with current Studio renderer
  spockify pentest-eval     Evaluation REPL in the current dir (add tui/run for other surfaces)
  spockify pentest-eval status
  spockify pentest-eval roster
  spockify pentest-eval drill
  spockify login            Device link + code login
  spockify logout           Clear saved credentials
  spockify whoami           Show login status
  spockify models           List models from the configured stack
  spockify model lab        List unpublished lab catalog candidates
  spockify model promote    No-op until a fixture CARD exists
  spockify help

Options:
  --harness <id>   Plugin harness id (default: spockify / runHarness)
  --tui            Fullscreen TUI mode (btop-style)
  --model <id>     Model (default: Auto → 20b/120b; lab ids → local Ollama)
  --mode <m>       plan|ask|build|agent (plan/ask read-only; build/agent writes)
  --think <level>  off|low|medium|high|heavy
  --orch <id>      Lab orchestrator (default: lab-orchestrator)
  --exec <id>      Lab executor (default: lab-executor)
  --workers <n>    Lab parallel executors / bench instance workers
  --max-rounds <n> Lab plan→exec→review rounds (default: 5)
  --rounds <n>     Same as --max-rounds
  --subset <id>    Bench: lite|verified (default: lite)
  --slice <spec>   Bench: instance slice (default: 0:1)
  --filter <re>    Bench: instance-id regex
  --output <dir>   Bench: output directory
  --install        Bench: pip install mini-swe-agent (mini driver)
  --driver         Bench swe: harness (default) | mini
  --ask            Read-only tools (alias --mode plan)
  --yolo           Auto-approve mutating tools (80-turn horizon)
  --max-turns <n>  Agent loop budget (default 48; yolo 80; max 80; or SPOCKIFY_MAX_TURNS)
  --cwd <path>     Workspace root (default: .)
  --base-url <url> Spockify host (auto: SPOCKIFY_BASE_URL → WEBUI_URL → saved host → local → ${DEFAULT_BASE_URL})
  --vision-model <id> Studio vision reviewer (default: local qwen3.5:2b)
  --image-model <id> Optional configured image provider
  --transport <id> Studio planning transport: openai|ollama
  --api-key <key>  Provider key (prefer SPOCKIFY_API_KEY; device login is for Open WebUI)
  --no-open        Don't open browser on login
  --dry-run        Lab/bench: validate only (no heavy runs)

Local compatible provider:
  export SPOCKIFY_BASE_URL=http://127.0.0.1:11434
  export SPOCKIFY_API_KEY=local-only   # placeholder only for a server without auth
  spockify models
  spockify --model <installed-model-id> --ask "Explain this repository"
  # Use your real provider key when authentication is enabled.

Auth:
  spockify login   Visit the link, enter the code, Approve (mints a virtual key)
`);
}

function parseArgs(argv: string[]) {
  const flags: Record<string, string | boolean> = {};
  const positionals: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--') {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (a.startsWith('--')) {
      const key = a.slice(2);
      if (
        key === 'ask' ||
        key === 'yolo' ||
        key === 'no-open' ||
        key === 'help' ||
        key === 'tui' ||
        key === 'repl' ||
        key === 'cli' ||
        key === 'dry-run' ||
        key === 'install'
      ) {
        flags[key] = true;
        continue;
      }
      const next = argv[i + 1];
      if (!next || next.startsWith('-')) {
        flags[key] = true;
      } else {
        flags[key] = next;
        i++;
      }
      continue;
    }
    if (a.startsWith('-') && a.length === 2) {
      flags[a.slice(1)] = true;
      continue;
    }
    positionals.push(a);
  }
  return { flags, positionals };
}

async function resolveSessionBaseUrl(
  flags: Record<string, string | boolean>,
): Promise<string> {
  const explicit =
    typeof flags['base-url'] === 'string' ? flags['base-url'] : undefined;
  return discoverBaseUrl(explicit, loadCredentials()?.baseUrl);
}

async function ensureApiKey(
  flags: Record<string, string | boolean>,
  baseUrl: string,
): Promise<string> {
  let apiKey = resolveApiKey(
    typeof flags['api-key'] === 'string' ? flags['api-key'] : undefined,
    baseUrl,
  );

  if (!apiKey) {
    console.log('No API key — starting device login…');
    const loginBase = webUiBaseForLogin(baseUrl);
    const creds = await deviceLogin({
      baseUrl: loginBase,
      open: !flags['no-open'],
      onStatus: (m) => console.log(m),
    });
    apiKey = creds.accessToken;
  }

  if (
    typeof flags['api-key'] === 'string' &&
    flags['api-key'] &&
    !loadCredentials()
  ) {
    saveCredentials({
      accessToken: String(flags['api-key']),
      baseUrl,
      updatedAt: new Date().toISOString(),
    });
  }

  return apiKey;
}

async function main(): Promise<void> {
  const { flags, positionals } = parseArgs(process.argv.slice(2));
  if (flags.help || positionals[0] === 'help' || positionals[0] === '-h') {
    printHelp();
    return;
  }

  // Refuse to start when this CLI dist is paired with an older harness dist.
  assertCliPackages();

  const cmd = positionals[0];

  if (cmd === 'pentest-eval') {
    const code = await runPentestEval(positionals.slice(1), { flags });
    process.exitCode = code;
    return;
  }

  if (cmd === 'studio') {
    const sub = positionals[1];
    const request = sub === 'create' ? positionals.slice(2).join(' ') : positionals.slice(3).join(' ');
    const projectDir = sub === 'create'
      ? typeof flags.output === 'string' ? flags.output : path.join(
        process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'),
        'spockify', 'studio', `${Date.now()}-${request.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 32)}-${randomUUID().slice(0, 8)}`,
      )
      : positionals[2];
    if (!['create', 'revise', 'retry', 'rebuild'].includes(sub || '') || typeof projectDir !== 'string' || (sub === 'create' || sub === 'revise') && !request) {
      throw new Error('Usage: spockify studio create "brief" [--output <project-dir>] | spockify studio revise <project-dir> "request" | spockify studio retry <project-dir> | spockify studio rebuild <project-dir>');
    }
    const transport = typeof flags.transport === 'string' ? flags.transport : 'openai';
    if (!['openai', 'ollama'].includes(transport)) throw new Error('--transport must be openai or ollama');
    const base = transport === 'ollama' ? (typeof flags['base-url'] === 'string' ? flags['base-url'] : 'http://127.0.0.1:11434') : liteLlmBaseForApi(await resolveSessionBaseUrl(flags));
    const apiKey = transport === 'openai' ? await ensureApiKey(flags, base) : undefined;
    const require = createRequire(__filename);
    const presentationRoot = path.dirname(require.resolve('@spockify/presentation/package.json'));
    const script = path.join(presentationRoot, 'src', 'cli.mjs');
    const args = sub === 'create' ? ['create', request, projectDir] : sub === 'retry' || sub === 'rebuild' ? [sub, projectDir] : ['revise', projectDir, request];
    args.push('--base-url', base, '--model', typeof flags.model === 'string' ? flags.model : 'gpt-oss-20b', '--transport', transport);
    if (typeof flags['vision-model'] === 'string') args.push('--vision-model', flags['vision-model']);
    if (typeof flags['image-model'] === 'string') args.push('--image-model', flags['image-model']);
    if (typeof flags['image-base-url'] === 'string') args.push('--image-base-url', flags['image-base-url']);
    const rawStudioArgs = process.argv.slice(2);
    const hasMissingSource = rawStudioArgs.some((arg, index) => {
      if (arg !== '--source-file') return false;
      const next = rawStudioArgs[index + 1];
      return !next || next.startsWith('--');
    });
    if (hasMissingSource) throw new Error('--source-file requires a file path');
    const sourceFiles = rawStudioArgs.flatMap((arg, index, argv) => arg === '--source-file' ? [argv[index + 1]!] : []);
    for (const file of sourceFiles) args.push('--source-file', file);
    if (typeof flags['cover-image'] === 'string') args.push('--cover-image', flags['cover-image']);
    process.stderr.write(`[Studio] project ${projectDir}\n`);
    await new Promise<void>((resolve, reject) => {
      const child = spawn(process.execPath, [script, ...args], { stdio: 'inherit', env: { ...process.env, ...(apiKey ? { SPOCKIFY_API_KEY: apiKey } : {}) } });
      child.once('error', reject);
      child.once('exit', code => code === 0 ? resolve() : reject(new Error(`Studio exited with status ${code}`)));
    });
    return;
  }

  const baseUrl = await resolveSessionBaseUrl(flags);

  if (cmd === 'harness') {
    const apiKey = resolveApiKey(
      typeof flags['api-key'] === 'string' ? flags['api-key'] : undefined,
      baseUrl,
    );
    const code = await runHarnessCli(positionals.slice(1), {
      cwd: typeof flags.cwd === 'string' ? flags.cwd : process.cwd(),
      baseUrl,
      apiKey: apiKey || undefined,
    });
    process.exitCode = code;
    return;
  }

  // Session badge: which harness id is active (default spockify).
  const harnessFlag =
    typeof flags.harness === 'string' ? flags.harness : undefined;
  const harnessId =
    harnessFlag ||
    readActiveHarnessId(
      typeof flags.cwd === 'string' ? flags.cwd : process.cwd(),
    );
  if (
    cmd !== 'login' &&
    cmd !== 'logout' &&
    cmd !== 'whoami' &&
    cmd !== 'help' &&
    cmd !== 'model'
  ) {
    console.log(ansi.dim(`harness: ${harnessId}`));
  }

  if (cmd === 'login') {
    await deviceLogin({
      baseUrl: webUiBaseForLogin(baseUrl),
      open: !flags['no-open'],
      onStatus: (m) => console.log(m),
    });
    const creds = loadCredentials();
    if (creds?.user?.email) console.log(`User: ${creds.user.email}`);
    return;
  }

  if (cmd === 'logout') {
    clearCredentials();
    console.log('Logged out.');
    return;
  }

  if (cmd === 'whoami') {
    const creds = loadCredentials();
    const envKey = process.env.SPOCKIFY_API_KEY?.trim();
    const master = process.env.LITELLM_MASTER_KEY?.trim();
    console.log(`Resolved base: ${baseUrl}`);
    if (creds) {
      console.log(`Logged in via device credentials`);
      console.log(`  base:  ${creds.baseUrl}`);
      console.log(`  user:  ${creds.user?.email || creds.user?.name || '(unknown)'}`);
      console.log(`  key:   [redacted]`);
      console.log(`  since: ${creds.updatedAt}`);
    } else if (envKey) {
      console.log(`Using SPOCKIFY_API_KEY [redacted]`);
    } else if (master) {
      console.log(`LITELLM_MASTER_KEY is configured [redacted]; usable only for allowed local destinations`);
    } else {
      console.log('Not logged in. Run: spockify login');
      process.exitCode = 1;
    }
    return;
  }

  if (cmd === 'model') {
    process.exitCode = runModelCmd(positionals.slice(1));
    return;
  }

  if (cmd === 'models') {
    const apiKey = await ensureApiKey(flags, baseUrl);
    const models = await fetchStackModels({ apiKey, baseUrl });
    console.log(`${ansi.bold('Models')}  ${ansi.dim(baseUrl)}  (${models.length})`);
    for (const m of models) {
      const alias =
        m.aliases.length > 0 ? ansi.dim(`  (${m.aliases.join(', ')})`) : '';
      console.log(`  ${ansi.cyan(m.id)}${alias}`);
      if (m.blurb) console.log(`      ${ansi.dim(m.blurb)}`);
    }
    return;
  }

  if (cmd === 'bench') {
    const rest = positionals.slice(1);
    const mode = (rest[0] || 'help').toLowerCase();
    if (mode === 'help' || flags.help) {
      printBenchHelp();
      return;
    }
    // Offline route regret / harness kernel tests need no LiteLLM key.
    let apiKey: string | undefined;
    if (mode !== 'route' && mode !== 'kernel' && mode !== 'harness') {
      try {
        apiKey = await ensureApiKey(flags, baseUrl);
      } catch {
        apiKey =
          typeof flags['api-key'] === 'string'
            ? flags['api-key']
            : process.env.LITELLM_MASTER_KEY || process.env.SPOCKIFY_API_KEY;
      }
    }
    const workersRaw =
      typeof flags.workers === 'string' ? Number(flags.workers) : undefined;
    const packFlag =
      typeof flags.pack === 'string'
        ? flags.pack
        : undefined;
    const code = await runBench({
      mode,
      baseUrl: liteLlmBaseForApi(baseUrl),
      apiKey,
      model: typeof flags.model === 'string' ? flags.model : undefined,
      subset: typeof flags.subset === 'string' ? flags.subset : undefined,
      slice: typeof flags.slice === 'string' ? flags.slice : undefined,
      filter: typeof flags.filter === 'string' ? flags.filter : undefined,
      workers:
        workersRaw != null && Number.isFinite(workersRaw)
          ? Math.max(1, Math.min(8, Math.floor(workersRaw)))
          : undefined,
      output: typeof flags.output === 'string' ? flags.output : undefined,
      dryRun: Boolean(flags['dry-run']),
      install: Boolean(flags.install),
      driver: typeof flags.driver === 'string' ? flags.driver : undefined,
      pack: packFlag,
      extraArgs: rest.slice(1),
    });
    process.exitCode = code;
    return;
  }

  if (cmd === 'lab' || cmd === 'lab-agents') {
    const rest = positionals.slice(1);
    const first = (rest[0] || '').toLowerCase();
    const modelsOnly = ['models', 'model', 'ls', 'list'].includes(first);
    // Bare `spockify lab` → interactive lab-mode REPL (Node chrome).
    const interactive = !modelsOnly && rest.length === 0;
    const task = modelsOnly || interactive ? undefined : rest.join(' ');
    const cwd =
      typeof flags.cwd === 'string' ? path.resolve(flags.cwd) : process.cwd();
    let apiKey: string | undefined;
    try {
      apiKey = await ensureApiKey(flags, baseUrl);
    } catch {
      apiKey =
        typeof flags['api-key'] === 'string'
          ? flags['api-key']
          : process.env.LITELLM_MASTER_KEY || process.env.SPOCKIFY_API_KEY;
    }
    const orch =
      typeof flags.orch === 'string'
        ? flags.orch
        : process.env.SPOCKIFY_LAB_ORCH || 'lab-orchestrator';
    const execModel =
      typeof flags.exec === 'string'
        ? flags.exec
        : process.env.SPOCKIFY_LAB_EXEC || 'lab-executor';
    const workersRaw =
      typeof flags.workers === 'string'
        ? Number(flags.workers)
        : Number(process.env.SPOCKIFY_LAB_WORKERS || '4');
    const roundsFlag =
      typeof flags['max-rounds'] === 'string'
        ? flags['max-rounds']
        : typeof flags.rounds === 'string'
          ? flags.rounds
          : undefined;
    const maxRoundsRaw =
      roundsFlag != null
        ? Number(roundsFlag)
        : Number(process.env.SPOCKIFY_LAB_MAX_ROUNDS || '5');
    const workers = Number.isFinite(workersRaw)
      ? Math.max(1, Math.min(16, Math.floor(workersRaw)))
      : 4;
    const maxRounds = Number.isFinite(maxRoundsRaw)
      ? Math.max(1, Math.min(20, Math.floor(maxRoundsRaw)))
      : 5;
    const litellm = liteLlmBaseForApi(baseUrl);
    const email = loadCredentials()?.user?.email;

    if (interactive) {
      const code = await runLabRepl({
        apiKey,
        baseUrl: litellm,
        cwd,
        orch,
        execModel,
        workers,
        maxRounds,
        dryRun: Boolean(flags['dry-run']),
        email,
      });
      process.exitCode = code;
      return;
    }

    const code = await runLabAgents({
      task,
      modelsOnly,
      orch,
      execModel,
      workers,
      maxRounds,
      cwd,
      // Harness needs LiteLLM /v1 — not OWUI SPA on :30080/:3080.
      baseUrl: litellm,
      apiKey,
      dryRun: Boolean(flags['dry-run']),
    });
    process.exitCode = code;
    return;
  }

  const promptParts =
    cmd &&
    !['login', 'logout', 'whoami', 'models', 'model', 'chat', 'tui', 'lab', 'lab-agents', 'bench', 'agent'].includes(
      cmd,
    )
      ? positionals
      : positionals[0] === 'chat' || positionals[0] === 'agent'
        ? positionals.slice(1)
        : [];
  const prompt = promptParts.length ? promptParts.join(' ') : undefined;

  const modeFlag =
    typeof flags.mode === 'string' ? flags.mode.toLowerCase() : undefined;
  let mode: AgentMode = flags.ask ? 'ask' : 'agent';
  if (modeFlag === 'plan' || modeFlag === 'ask') mode = modeFlag;
  else if (modeFlag === 'build' || modeFlag === 'agent') mode = modeFlag;
  else if (flags.ask) mode = 'plan';
  const cwd =
    typeof flags.cwd === 'string'
      ? path.resolve(flags.cwd)
      : process.cwd();
  const maxTurnsRaw =
    typeof flags['max-turns'] === 'string'
      ? Number(flags['max-turns'])
      : undefined;
  const maxTurns =
    typeof maxTurnsRaw === 'number' && Number.isFinite(maxTurnsRaw) && maxTurnsRaw > 0
      ? Math.floor(maxTurnsRaw)
      : undefined;

  const userPinnedModel = typeof flags.model === 'string';
  const rawModel = userPinnedModel ? String(flags.model) : 'spockify-auto';
  const model = userPinnedModel
    ? resolveModelId(rawModel) || rawModel
    : 'spockify-auto';
  const userPinnedThink = typeof flags.think === 'string';
  const thinking: ThinkingMode | undefined = userPinnedThink
    ? isThinkingMode(flags.think)
      ? flags.think
      : normalizeThinkingMode(flags.think, 'off')
    : undefined;

  let sessionBaseUrl = baseUrl;
  let apiModel = model;
  let apiKey = resolveApiKey(
    typeof flags['api-key'] === 'string' ? flags['api-key'] : undefined,
    baseUrl,
  ) || '';

  if (isLabCatalogId(model)) {
    try {
      const pin = await resolveLabPinTarget({
        catalogId: model,
        configuredBaseUrl: baseUrl,
        explicitBaseUrl:
          typeof flags['base-url'] === 'string' ? flags['base-url'] : undefined,
        apiKey: apiKey || undefined,
      });
      sessionBaseUrl = pin.baseUrl;
      apiModel = pin.apiModel;
      if (pin.kind === 'ollama') {
        console.log(ansi.dim(`lab → ${pin.apiModel} @ ${pin.baseUrl}`));
      } else if (!apiKey) {
        apiKey = await ensureApiKey(flags, sessionBaseUrl);
      }
    } catch (err) {
      console.error(err instanceof Error ? err.message : err);
      process.exitCode = 1;
      return;
    }
  } else {
    apiKey = await ensureApiKey(flags, baseUrl);
  }

  const creds = loadCredentials();
  const email = creds?.user?.email || creds?.user?.name;

  const session = {
    apiKey,
    baseUrl: sessionBaseUrl,
    configuredBaseUrl: baseUrl,
    model,
    apiModel,
    mode,
    cwd,
    yolo: Boolean(flags.yolo),
    maxTurns,
    email,
    thinking,
    userPinnedThink,
    userPinnedModel,
  };

  if (flags.tui || cmd === 'tui') {
    if (prompt && cmd !== 'tui') {
      console.error('One-shot prompts use the REPL; omit --tui or drop the prompt.');
      process.exitCode = 1;
      return;
    }
    await runTui(session);
    return;
  }

  await runRepl({
    ...session,
    prompt,
    harnessId,
  });
}

main()
  .then(() => {
    // A resumed stdin or a keep-alive request would otherwise sit until
    // another Ctrl+C after the REPL has already quit.
    process.stdin.pause();
    process.stdin.unref?.();
    return exitAfterOutput(typeof process.exitCode === 'number' ? process.exitCode : 0);
  })
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    return exitAfterOutput(1);
  });
