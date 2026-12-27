import type { ModelTransport } from '@spockify/ide-client';
import { createHash } from 'node:crypto';
import {
  codingChildTimeoutMs,
  codingSpawnCap,
  codingSpawnEnabled,
  formatDoneDigest,
  mergeDigestUserMessage,
  parseSpawnCoding,
  spawnMarkerComplete,
  specsFromTaskCalls,
  stripSpawnCoding,
  timeoutDigest,
  type CodingSpawnSpec,
} from './codingSpawn';
import {
  isAutoModelId,
  isWriteTool,
  pinModelAfterWrite,
  thinkingRequestFields,
} from './catalog';
import {
  pickSessionModel,
  recommendViaTransport,
} from './sessionPicker';
import {
  DOER_CONTINUE_INJECT,
  isOnlyDispositionLine,
  isSocialTurn,
  isStructuredBlocked,
  isStructuredDoneOrBlocked,
} from './doer';
import {
  resolveDisposition,
  VerificationLedger,
  type TerminalDisposition,
} from './disposition';
import { compactThread, DEFAULT_COMPACT_TOKENS } from './compactMessages';
import { skillBodiesFromMessages } from './skills';
import { todosFromMessages } from './todos';
import { applyAttachedSkills } from './skills';
import { LoopDetector } from './loopDetect';
import { ReplayGuard, runToolsParallel } from './parallel';
import { PermissionMemory } from './permissions';
import type { ToolRegistry } from './registry';
import { authorizeTool } from './policy';
import {
  filterChildRegistry,
  killTaskAgent,
  runTaskBash,
  spawnTaskAgent,
} from './taskAgent';
import {
  isReadOnlyMode,
  normalizeMode,
  type AgentMessage,
  type AgentMode,
  type HarnessEvent,
  type HarnessPolicy,
  type HarnessSession,
  type ThinkingEffort,
  type TodoItem,
  type ToolCallRequest,
} from './types';

/** Agent default horizon (matches IDE spockify.agent.maxTurns). */
export const DEFAULT_AGENT_MAX_TURNS = 48;
/** YOLO / long-horizon eval-style budget. */
export const DEFAULT_YOLO_MAX_TURNS = 80;
export const AGENT_MAX_TURNS_HARD_CAP = 80;
export const DEFAULT_ASK_MAX_TURNS = 12;

const REPEATED_READ_NUDGE =
  'You have read the same unchanged file repeatedly. Use the information already returned. ' +
  'Take the next action requested by the user, or explain a real blocker; reread only if the file may have changed.';

export type OpenAiToolChoice =
  | 'auto'
  | 'none'
  | 'required'
  | { type: 'function'; function: { name: string } };

function resolveToolChoice(
  spec:
    | OpenAiToolChoice
    | ((turn: number) => OpenAiToolChoice | undefined)
    | undefined,
  turn: number,
): OpenAiToolChoice {
  if (!spec) return 'auto';
  if (typeof spec === 'function') return spec(turn) || 'auto';
  return spec;
}

export function resolveCliMaxTurns(opts: {
  mode: AgentMode;
  yolo: boolean;
  maxTurns?: number;
}): number {
  if (typeof opts.maxTurns === 'number' && Number.isFinite(opts.maxTurns) && opts.maxTurns > 0) {
    return Math.min(AGENT_MAX_TURNS_HARD_CAP, Math.max(1, Math.floor(opts.maxTurns)));
  }
  const fromEnv = Number(process.env.SPOCKIFY_MAX_TURNS);
  if (Number.isFinite(fromEnv) && fromEnv > 0) {
    return Math.min(AGENT_MAX_TURNS_HARD_CAP, Math.max(1, Math.floor(fromEnv)));
  }
  if (isReadOnlyMode(opts.mode)) return DEFAULT_ASK_MAX_TURNS;
  if (opts.yolo) return DEFAULT_YOLO_MAX_TURNS;
  return DEFAULT_AGENT_MAX_TURNS;
}

type OfferedTools = ReturnType<ToolRegistry['openAiTools']>;

function systemPrompt(
  mode: AgentMode,
  cwd: string,
  offeredTools: OfferedTools,
  nativeTools: boolean,
  agentsMd?: string,
  override?: string,
  skillBodies?: string[],
): string {
  const skills = skillBodies || [];
  const agentsBlock = agentsMd
    ? `\nProject memory (AGENTS.md / .spockify/AGENT.md):\n${agentsMd.slice(0, 12_000)}\n`
    : '';
  // Caller-owned roles and attached skills retain their existing contract.
  if (override?.trim()) {
    return applyAttachedSkills(
      `${override.trim()}\n\nWorking directory: ${cwd}${agentsBlock}`,
      skills,
    );
  }
  const names = offeredTools.map(tool => tool.function.name);
  const has = (name: string) => names.includes(name);
  const readOnly = isReadOnlyMode(mode);
  const editors = ['apply_patch', 'edit_file', 'write_file'].filter(has);
  const readers = ['grep', 'glob', 'glob_file_search', 'read', 'read_file'].filter(has);
  const shell = ['shell', 'bash'].find(has);
  const verifier = has('run_tests') ? 'run_tests' : shell;
  const guidance = ['Use only the tools offered on this turn and their declared arguments.'];
  if (names.length) {
    guidance.push('Prefer executing available tools over pasting commands for the user.');
    if (has('apply_patch')) guidance.push('Prefer apply_patch SEARCH/REPLACE; unified diffs are rejected.');
    if (readers.length) guidance.push(`Use ${readers.join('/')} for focused inspection; use line ranges when the schema supports them.`);
    if (shell) guidance.push(`Keep ${shell} focused; do not exfiltrate secrets.`);
    if (!readOnly && editors.length && verifier) {
      guidance.push(`You MUST ${editors.join(' or ')} to production source before calling ${verifier} for tests — do not repeat verification with an empty git diff.`);
      guidance.push(`After edits, inspect their results, then verify using ${verifier}. Repair failures before claiming completion.`);
    }
    if (has('read_diagnostics')) guidance.push('Use read_diagnostics to inspect available diagnostics.');
    if (!readOnly && has('git_reset')) guidance.push('Use git_reset when a failed change needs rollback.');
    guidance.push('Be concise after tools finish. Do not claim verification without observed evidence.');
  } else {
    guidance.push('No tools are available on this turn. Answer from the supplied information; do not claim workspace inspection, changes or executed checks.');
  }
  const modeBlock = readOnly
    ? 'Mode: PLAN/ASK (read-only). Do not modify the workspace.'
    : names.length ? 'Mode: BUILD/AGENT. Work within the offered capabilities.'
      : 'Mode: ANALYSIS (no tools). Produce the requested answer from the supplied context.';
  const toolProtocol = !names.length ? '' : nativeTools
    ? 'Use the supplied native tool schemas. The function arguments must be the parameter object itself, without an extra name/arguments envelope. Do not invent tool names or arguments.'
    : `Native tool calls are unavailable. Emit tool requests as JSON in a fenced block labelled tool. Each JSON object must have a name from the offered tools and arguments matching its schema.\nAvailable tool schemas:\n${JSON.stringify(offeredTools)}`;
  return applyAttachedSkills(
    `You are Spockify — an OpenCode-shaped coding agent in the user's terminal.

Working directory: ${cwd}
${agentsBlock}
Tools: ${names.length ? names.join(', ') : 'none'}.

CRITICAL:
${guidance.map(line => '- ' + line).join('\n')}

${modeBlock}

${toolProtocol}`,
    skills,
  );
}

function emit(
  onEvent: ((e: HarnessEvent) => void) | undefined,
  event: HarnessEvent,
): void {
  onEvent?.(event);
}

function toApiMessages(messages: AgentMessage[], nativeTools = true) {
  return messages.map((m) => {
    if (m.role === 'tool') {
      if (!nativeTools) return { role: 'user' as const, content: `Tool result (${m.name || 'tool'}):\n${m.content}` };
      return {
        role: 'tool' as const,
        content: m.content,
        tool_call_id: m.toolCallId,
        name: m.name,
      };
    }
    if (m.role === 'assistant' && m.toolCalls?.length) {
      if (!nativeTools) return { role: 'assistant' as const, content: /```tool\b/.test(m.content || '') ? m.content : [m.content || '', ...m.toolCalls.map(c => '```tool\n' + JSON.stringify({ name: c.name, arguments: c.arguments === undefined ? {} : c.arguments }) + '\n```')].filter(Boolean).join('\n') };
      return {
        role: 'assistant' as const,
        content: m.content || null,
        tool_calls: m.toolCalls.map((c) => ({
          id: c.id,
          type: 'function' as const,
          function: {
            name: c.name,
            arguments: JSON.stringify(c.arguments === undefined ? {} : c.arguments),
          },
        })),
      };
    }
    return { role: m.role, content: m.content };
  });
}

let toolIdSeq = 1;
function newId(): string {
  return `call_${Date.now().toString(36)}_${toolIdSeq++}`;
}

function childSystemPrompt(kind: string, goal: string): string {
  return `You are a TaskAgent (${kind}). Complete this goal with tools only. Do not spawn children.\n\n${goal}`;
}

async function runCodingChildren(options: {
  specs: CodingSpawnSpec[];
  transport: ModelTransport;
  registry: ToolRegistry;
  model: string;
  cwd: string;
  yolo: boolean;
  signal?: AbortSignal;
  onEvent?: (e: HarnessEvent) => void;
}): Promise<string> {
  const cap = codingSpawnCap();
  const picked = options.specs.slice(0, cap);
  const timeoutMs = codingChildTimeoutMs();
  const parts: string[] = new Array(picked.length).fill('');
  await Promise.all(
    picked.map(async (spec, i) => {
      const handle = spawnTaskAgent(spec.kind);
      emit(options.onEvent, { type: 'taskSpawn', id: handle.id, kind: spec.kind });
      if (options.signal) {
        if (options.signal.aborted) handle.abort.abort();
        else {
          options.signal.addEventListener(
            'abort',
            () => handle.abort.abort(),
            { once: true },
          );
        }
      }
      const work = (async (): Promise<string> => {
        if (spec.kind === 'bash') {
          const command = spec.command || spec.prompt || 'true';
          const decision = authorizeTool({ tool: 'shell', args: { command } });
          if (decision.action === 'deny' || decision.action === 'ask') {
            return formatDoneDigest({
              id: handle.id,
              kind: spec.kind,
              prompt: command,
              bash: {
                ok: false,
                content: `blocked:${decision.reason}`,
                error: `blocked:${decision.reason}`,
              },
            });
          }
          const r = await runTaskBash(handle, command, options.cwd, timeoutMs);
          if (r.error === 'blocked:timeout' || handle.abort.signal.aborted) {
            return timeoutDigest(handle.id, spec.kind, command);
          }
          return formatDoneDigest({
            id: handle.id,
            kind: spec.kind,
            prompt: command,
            bash: r,
          });
        }
        const childReg = filterChildRegistry(options.registry, spec.kind);
        const childMessages = await runAgentTurn({
          transport: options.transport,
          registry: childReg,
          model: options.model,
          mode: spec.kind === 'explore' ? 'plan' : 'build',
          messages: [{ role: 'user', content: spec.prompt }],
          cwd: options.cwd,
          yolo: options.yolo,
          maxTurns: 8,
          signal: handle.abort.signal,
          systemPrompt: childSystemPrompt(spec.kind, spec.prompt),
          allowCodingSpawn: false,
        });
        if (handle.abort.signal.aborted) {
          return timeoutDigest(handle.id, spec.kind, spec.prompt);
        }
        return formatDoneDigest({
          id: handle.id,
          kind: spec.kind,
          prompt: spec.prompt,
          messages: childMessages,
        });
      })();
      void work.catch(() => undefined);
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const raced = await Promise.race([
          work.then((digest) => ({ timedOut: false as const, digest })),
          new Promise<{ timedOut: true }>((resolve) => {
            timer = setTimeout(() => {
              if (!handle.abort.signal.aborted) handle.abort.abort();
              resolve({ timedOut: true });
            }, timeoutMs);
          }),
        ]);
        parts[i] = raced.timedOut
          ? timeoutDigest(handle.id, spec.kind, spec.prompt)
          : raced.digest;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        parts[i] =
          handle.abort.signal.aborted || /abort/i.test(msg)
            ? timeoutDigest(handle.id, spec.kind, spec.prompt)
            : formatDoneDigest({
                id: handle.id,
                kind: spec.kind,
                prompt: spec.prompt,
                bash: { ok: false, content: '', error: msg },
              });
      } finally {
        if (timer) clearTimeout(timer);
        killTaskAgent(handle);
        emit(options.onEvent, { type: 'taskDone', id: handle.id });
      }
    }),
  );
  return parts.filter(Boolean).join('\n\n');
}

/** Parse ```tool JSON fences (OSS models that don't emit native tool_calls). */
export function parseToolFences(text: string): ToolCallRequest[] {
  const out: ToolCallRequest[] = [];
  const fence = /```tool(?:\s+\w+)?\s*\n([\s\S]*?)```/gi;
  let m: RegExpExecArray | null;
  while ((m = fence.exec(text))) {
    const body = (m[1] || '').trim();
    if (!body) continue;
    try {
      const parsed = JSON.parse(body) as {
        name?: string;
        tool?: string;
        arguments?: unknown;
        args?: unknown;
        id?: string;
      };
      const name = parsed.name || parsed.tool;
      if (!name || typeof name !== 'string') continue;
      const argsRaw = Object.prototype.hasOwnProperty.call(parsed, 'arguments') ? parsed.arguments
        : Object.prototype.hasOwnProperty.call(parsed, 'args') ? parsed.args : {};
      const args = argsRaw as Record<string, unknown>;
      out.push({ id: parsed.id || newId(), name, arguments: args });
    } catch {
      /* ignore */
    }
  }
  return out;
}

/** Recover a model's qualified native-tool name only when that tool was offered. */
export function normalizeOfferedToolAlias(
  name: string,
  offeredTools: Array<{ function: { name: string } }>,
): string {
  const prefix = 'assistant.functions.';
  if (!name.startsWith(prefix)) return name;
  const unqualified = name.slice(prefix.length);
  return offeredTools.some((tool) => tool.function.name === unqualified)
    ? unqualified
    : name;
}

function stripToolFences(text: string): string {
  return text.replace(/```tool(?:\s+\w+)?\s*\n[\s\S]*?```/gi, '').trim();
}

/** One repair turn when model emits a markdown command fence with zero tool_calls. */
export function maybeFenceRepairHint(text: string, toolCalls: ToolCallRequest[]): string | null {
  if (toolCalls.length) return null;
  if (/```(?:bash|sh|shell|zsh)\s*\n[\s\S]*?```/i.test(text)) {
    return (
      'That was not a tool call. Emit a real tool call now ' +
      '(native tool_calls or a ```tool JSON fence), do not only paste a shell fence.'
    );
  }
  return null;
}

function latestUserText(messages: AgentMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m?.role === 'user' && m.content !== DOER_CONTINUE_INJECT) {
      return m.content;
    }
  }
  return '';
}

export async function runAgentTurn(options: {
  transport: ModelTransport;
  registry: ToolRegistry;
  model: string;
  mode: AgentMode;
  thinking?: ThinkingEffort;
  messages: AgentMessage[];
  cwd: string;
  yolo: boolean;
  maxTurns?: number;
  signal?: AbortSignal;
  agentsMd?: string;
  /** When set, replaces the default harness system prompt body. */
  systemPrompt?: string;
  todos?: TodoItem[];
  readSet?: Set<string>;
  parallelTools?: boolean;
  permissions?: PermissionMemory;
  writeRequiresRead?: boolean;
  loopDetector?: LoopDetector;
  confirm?: (
    name: string,
    args: Record<string, unknown>,
  ) => Promise<boolean>;
  askUser?: (prompt: string) => Promise<string>;
  onEvent?: (e: HarnessEvent) => void;
  /** Up to 2 skill bodies injected into the system prompt. */
  skillBodies?: string[];
  /** Default: build/agent unless SPOCKIFY_CODING_SPAWN=0. Children must pass false. */
  allowCodingSpawn?: boolean;
  /**
   * When false, a final assistant message with no tool calls ends the turn.
   * Default true for agent/build (injects the coding `done | blocked:policy` nudge once).
   */
  continueOnProse?: boolean;
  /** When true, Auto keeps this think level instead of the picker's. */
  userPinnedThink?: boolean;
  /** Override model for the Auto session-start recommend call. */
  recommendModel?: string;
  /** Compact older tool dumps once the thread exceeds this many tokens. */
  compactAtTokens?: number;
  /**
   * Per-turn tool_choice. Omitted means 'auto' (coding default).
   * A function is called with the 0-based turn index.
   */
  toolChoice?:
    | OpenAiToolChoice
    | ((turn: number) => OpenAiToolChoice | undefined);
  /**
   * When set, only these tool names are offered on that turn.
   * Undefined keeps the full registry list. Coding default is unset.
   */
  visibleTools?: () => string[] | undefined;
  /**
   * Replaces the coding doer continue inject when the model answers in prose.
   * Only used when continue-on-prose is active.
   */
  proseNudge?: string;
  /**
   * How many prose-only replies get a continue nudge before the turn ends.
   * Coding default is 1. Eval drivers may raise it. Ignored when
   * continueOnProse is false.
   */
  proseContinueLimit?: number;
  /**
   * When false, a prose `done` line does not end the turn. Eval drivers
   * set this so a narration cannot skip the required tool. Default true.
   */
  honorStructuredDone?: boolean;
  /** Skip the SWE "edit tracked source before re-testing" nudge. */
  skipRepoRepairNudge?: boolean;
}): Promise<AgentMessage[]> {
  const {
    transport,
    registry,
    mode,
    cwd,
    yolo,
    signal,
    confirm,
    onEvent,
    agentsMd,
    askUser,
  } = options;
  let model = options.model;
  let thinking = options.thinking;
  let pinLocked = false;
  let lastResolved = model;
  const maxTurns = resolveCliMaxTurns({
    mode,
    yolo,
    maxTurns: options.maxTurns,
  });
  const readSet = options.readSet || new Set<string>();
  const todos = options.todos ?? [];
  if (!todos.length) {
    for (const item of todosFromMessages(options.messages)) todos.push(item);
  }
  const permissions = options.permissions || new PermissionMemory();
  const activeSkills = options.skillBodies ?? [];
  if (activeSkills.length > 2) activeSkills.splice(2);
  if (!activeSkills.length) {
    for (const body of skillBodiesFromMessages(options.messages)) {
      if (activeSkills.length >= 2) break;
      activeSkills.push(body);
    }
  }
  const detector =
    options.loopDetector ||
    new LoopDetector({ window: 20, threshold: 5 });
  const replay = new ReplayGuard();
  const parallelTools = options.parallelTools !== false;
  const social = isSocialTurn(latestUserText(options.messages));
  if (social) thinking = 'off';
  const doer = !isReadOnlyMode(mode);
  const continueOnProse = doer && !social && options.continueOnProse !== false;
  const proseContinueLimit = continueOnProse
    ? Math.max(1, options.proseContinueLimit ?? 1)
    : 0;
  const allowCodingSpawn =
    !social &&
    options.allowCodingSpawn !== false &&
    codingSpawnEnabled() &&
    !isReadOnlyMode(mode);
  let proseContinues = 0;
  let spawnRoundUsed = false;
  let writeOkCount = 0;
  let runTestsCount = 0;
  let emptyPatchThrashNudge = false;
  let repeatedReadNudgeUsed = false;
  let repeatedReadControlMessage: AgentMessage | undefined;
  let repeatedReadControlIncluded = false;
  const repeatedReadTurns = new Map<string, number>();
  const lastRealUserText = (): string => {
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (m?.role === 'user' && m.content !== DOER_CONTINUE_INJECT &&
          m !== repeatedReadControlMessage) {
        return m.content;
      }
    }
    return '';
  };
  /** Control nudge and a bare done|blocked line stay out of the chat transcript. */
  const present = (dropTrailingMarker: boolean): AgentMessage[] => {
    const out = messages.filter(
      (m) => !(m === repeatedReadControlMessage ||
        (m.role === 'user' && m.content === DOER_CONTINUE_INJECT)),
    );
    if (dropTrailingMarker && out.length) {
      const last = out[out.length - 1];
      if (
        last?.role === 'assistant' &&
        isOnlyDispositionLine(String(last.content || ''))
      ) {
        out.pop();
      }
    }
    return out;
  };
  const ledger = new VerificationLedger();
  const writtenRelPaths = new Set<string>();

  const emitDone = (
    extra: {
      cancelled?: boolean;
      exhausted?: boolean;
      failed?: boolean;
      blocked?: boolean;
    } = {},
  ) => {
    const reason: TerminalDisposition = resolveDisposition({
      ...extra,
      ledger,
    });
    emit(onEvent, {
      type: 'done',
      cancelled: extra.cancelled || reason === 'cancelled',
      reason,
    });
  };

  const messages: AgentMessage[] = [
    {
      role: 'system',
      content: systemPrompt(
        mode,
        cwd,
        [],
        transport.nativeToolCalls !== false,
        agentsMd,
        options.systemPrompt,
        activeSkills,
      ),
    },
    ...options.messages.filter((m) => m.role !== 'system'),
  ];
  if (social && messages[0]?.role === 'system') {
    messages[0].content +=
      '\n\nThe user is only greeting you. Reply in one or two sentences. Do not use tools, mention files, or describe the workspace.';
  }

  const tools = social
    ? []
    : allowCodingSpawn
      ? registry.openAiTools(mode)
      : registry.openAiTools(mode).filter((t) => t.function.name !== 'task');
  let repairUsed = false;

  if (isAutoModelId(model)) {
    const firstUser = messages.find((m) => m.role === 'user')?.content || '';
    const pin = await pickSessionModel({
      userModel: model,
      userThink: options.userPinnedThink || social ? thinking : undefined,
      prompt: social || isReadOnlyMode(mode) ? '' : firstUser,
      recommend:
        isReadOnlyMode(mode) || typeof transport.chatCompletions !== 'function'
          ? undefined
          : (p) =>
              recommendViaTransport(
                transport,
                p,
                options.recommendModel,
              ),
    });
    model = pin.model;
    thinking = pin.think;
    lastResolved = pin.model;
    emit(onEvent, {
      type: 'status',
      text: `auto → ${pin.model} think=${pin.think}`,
    });
    emit(onEvent, {
      type: 'model',
      requested: options.model,
      resolved: pin.model,
    });
  }

  for (let turn = 0; turn < maxTurns; turn++) {
    if (signal?.aborted) {
      emitDone({ cancelled: true });
      return present(false);
    }
    const allowTools = options.visibleTools?.();
    const offeredTools = allowTools
      ? tools.filter((t) => allowTools.includes(t.function.name))
      : tools;
    const offeredNames = new Set(offeredTools.map((tool) => tool.function.name));
    const head = messages[0];
    if (head?.role === 'system') {
      head.content = systemPrompt(mode, cwd, offeredTools, transport.nativeToolCalls !== false,
        agentsMd, options.systemPrompt, activeSkills);
      if (social) head.content +=
        '\n\nThe user is only greeting you. Reply in one or two sentences. Do not use tools, mention files, or describe the workspace.';
    }
    const packed = compactThread(messages, {
      maxTokens: options.compactAtTokens ?? DEFAULT_COMPACT_TOKENS,
      todos,
      skillBodies: activeSkills,
    });
    if (packed.compacted) {
      messages.splice(0, messages.length, ...packed.messages);
      emit(onEvent, { type: 'compact', ok: true });
    }
    emit(onEvent, { type: 'status', text: `model turn ${turn + 1}` });

    let text = '';
    const toolCalls: ToolCallRequest[] = [];
    const acc = new Map<
      number,
      { id: string; name: string; argumentsRaw: string }
    >();
    let modelAnnounced = false;
    let resolvedAnnounced: string | undefined;
    let spawnBreak: CodingSpawnSpec[] | null = null;

    // Queueing a nudge on the final turn does not mean a later model request
    // was answered. Wait for its first response before recording inclusion.
    const guidanceInRequest = Boolean(repeatedReadControlMessage &&
      !repeatedReadControlIncluded && messages.includes(repeatedReadControlMessage));
    try {
      for await (const chunk of transport.streamChatCompletions(
        {
          model,
          messages: toApiMessages(messages, transport.nativeToolCalls !== false) as never,
          stream: true,
          tools: transport.nativeToolCalls !== false && offeredTools.length ? offeredTools : undefined,
          tool_choice: transport.nativeToolCalls !== false && offeredTools.length
            ? resolveToolChoice(options.toolChoice, turn)
            : undefined,
          ...thinkingRequestFields(model, thinking),
        },
        signal,
      )) {
        if (guidanceInRequest && !repeatedReadControlIncluded) {
          repeatedReadControlIncluded = true;
          emit(onEvent, { type: 'status', text: 'guidance: repeated-read included in model request' });
        }
        const resolved =
          chunk.workerModel ||
          (chunk.model && chunk.model !== model ? chunk.model : undefined);
        if (!modelAnnounced) {
          emit(onEvent, {
            type: 'model',
            requested: model,
            resolved,
          });
          modelAnnounced = true;
          resolvedAnnounced = resolved;
        } else if (resolved && resolved !== resolvedAnnounced) {
          emit(onEvent, {
            type: 'model',
            requested: model,
            resolved,
          });
          resolvedAnnounced = resolved;
        }
        if (resolved && !pinLocked) lastResolved = resolved;
        if (chunk.reasoning) {
          emit(onEvent, { type: 'thinking', content: chunk.reasoning });
        }
        if (chunk.content) {
          text += chunk.content;
          emit(onEvent, { type: 'text', content: chunk.content });
        }
        if (chunk.spockifyAgents) {
          emit(onEvent, { type: 'agents', run: chunk.spockifyAgents });
        }
        if (chunk.toolCalls?.length) {
          for (const [i, tc] of chunk.toolCalls.entries()) {
            acc.set(i, {
              id: tc.id || `call_${i}`,
              name: tc.name || '',
              argumentsRaw:
                tc.argumentsRaw ||
                (tc.arguments !== undefined ? JSON.stringify(tc.arguments) : ''),
            });
          }
        }
        if (
          allowCodingSpawn && offeredNames.has('task') && !acc.size &&
          !spawnRoundUsed &&
          spawnMarkerComplete(text)
        ) {
          const specs = parseSpawnCoding(text);
          if (specs.length) {
            spawnBreak = specs;
            break;
          }
        }
      }
      if (!modelAnnounced) {
        emit(onEvent, { type: 'model', requested: model });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      emit(onEvent, { type: 'error', message: msg });
      throw err;
    }

    for (const row of [...acc.values()]) {
      if (!row.name) continue;
      let args: Record<string, unknown> = {};
      try {
        args = row.argumentsRaw
          ? (JSON.parse(row.argumentsRaw) as Record<string, unknown>)
          : {};
      } catch {
        args = { raw: row.argumentsRaw };
      }
      toolCalls.push({ id: row.id, name: row.name, arguments: args });
    }

    if (!social && !toolCalls.length && text && !spawnBreak) {
      for (const fc of parseToolFences(text)) {
        toolCalls.push(fc);
      }
      if (toolCalls.length) {
        text = stripToolFences(text);
      }
    }
    if (social) {
      toolCalls.length = 0;
      spawnBreak = null;
    }

    for (const call of toolCalls) {
      call.name = normalizeOfferedToolAlias(call.name, offeredTools);
    }

    if (
      allowCodingSpawn && offeredNames.has('task') && !toolCalls.length &&
      !spawnRoundUsed &&
      !spawnBreak &&
      spawnMarkerComplete(text)
    ) {
      const specs = parseSpawnCoding(text);
      if (specs.length) spawnBreak = specs;
    }

    if (allowCodingSpawn && offeredNames.has('task') && !toolCalls.length && !spawnRoundUsed && spawnBreak?.length) {
      const notes = stripSpawnCoding(text);
      if (notes) messages.push({ role: 'assistant', content: notes });
      const digest = await runCodingChildren({
        specs: spawnBreak,
        transport,
        registry,
        model,
        cwd,
        yolo,
        signal,
        onEvent,
      });
      spawnRoundUsed = true;
      messages.push({
        role: 'user',
        content: mergeDigestUserMessage(digest, notes),
      });
      continue;
    }

    if (!toolCalls.length) {
      const hint =
        !social && !repairUsed ? maybeFenceRepairHint(text, toolCalls) : null;
      if (hint) {
        repairUsed = true;
        if (text) messages.push({ role: 'assistant', content: text });
        messages.push({ role: 'user', content: hint });
        continue;
      }
      if (text) messages.push({ role: 'assistant', content: text });
      if (
        continueOnProse &&
        // A generated no-tool role cannot act on the default tool nudge.
        // Explicit role prompts and caller-supplied nudges retain their policy.
        (offeredTools.length > 0 || Boolean(options.systemPrompt?.trim()) || Boolean(options.proseNudge?.trim())) &&
        proseContinues < proseContinueLimit &&
        !(options.honorStructuredDone !== false && isStructuredDoneOrBlocked(text)) &&
        !isSocialTurn(lastRealUserText())
      ) {
        proseContinues += 1;
        messages.push({
          role: 'user',
          content: options.proseNudge?.trim() || DOER_CONTINUE_INJECT,
        });
        continue;
      }
      emitDone({ blocked: isStructuredBlocked(text) });
      return present(proseContinues > 0);
    }

    messages.push({
      role: 'assistant',
      content: text,
      toolCalls,
    });

    const accepted: ToolCallRequest[] = [];
    for (const call of toolCalls) {
      if (signal?.aborted) {
        emit(onEvent, { type: 'toolKilled', id: call.id, name: call.name });
        emitDone({ cancelled: true });
        return present(false);
      }
      const replayErr = replay.check(call.id);
      if (replayErr) {
        emit(onEvent, {
          type: 'toolResult',
          id: call.id,
          name: call.name,
          ok: false,
          content: '',
          error: replayErr,
        });
        messages.push({
          role: 'tool',
          name: call.name,
          toolCallId: call.id,
          content: `ERROR: ${replayErr}`,
        });
        continue;
      }
      if (!offeredNames.has(call.name)) {
        const error = `Tool not offered on this turn: ${call.name}`;
        emit(onEvent, {
          type: 'toolResult', id: call.id, name: call.name,
          ok: false, content: '', error,
        });
        messages.push({
          role: 'tool', name: call.name, toolCallId: call.id,
          content: `ERROR: ${error}`,
        });
        continue;
      }
      const argumentError = registry.argumentError(call.name, call.arguments);
      if (argumentError) {
        emit(onEvent, { type: 'toolResult', id: call.id, name: call.name,
          ok: false, content: '', error: argumentError });
        messages.push({ role: 'tool', name: call.name, toolCallId: call.id,
          content: `ERROR: ${argumentError}` });
        continue;
      }
      if (call.name !== 'task') emit(onEvent, {
        type: 'toolStart',
        id: call.id,
        name: call.name,
        arguments: call.arguments,
      });
      accepted.push(call);
    }

    // Native task calls share the ordinary preflight and assistant tool round.
    // Only selected calls may start/spawn; rejected or capped calls retain IDs.
    const selectedTasks: Array<{ call: ToolCallRequest; spec: CodingSpawnSpec }> = [];
    for (const call of accepted.filter(call => call.name === 'task')) {
      let error: string | null = null;
      const spec = specsFromTaskCalls([call], 1)[0];
      if (!allowCodingSpawn || spawnRoundUsed) error = 'Coding spawn round unavailable';
      else if (!spec) error = 'Invalid task arguments: supply a supported kind and a nonempty string goal';
      else if (selectedTasks.length >= codingSpawnCap()) error = 'Coding spawn cap reached';
      else if (registry.isMutating('task') && !yolo && confirm && !permissions.allows('task', call.arguments)) {
        if (!await confirm('task', call.arguments)) error = 'User denied tool';
        else permissions.remember('task', call.arguments);
      }
      if (signal?.aborted) error = 'Coding spawn cancelled';
      if (error) {
        emit(onEvent, { type: 'toolResult', id: call.id, name: call.name, ok: false, content: '', error });
        messages.push({ role: 'tool', name: call.name, toolCallId: call.id, content: `ERROR: ${error}` });
      } else if (spec) selectedTasks.push({ call, spec });
    }
    if (selectedTasks.length) {
      for (const { call } of selectedTasks) emit(onEvent, {
        type: 'toolStart', id: call.id, name: call.name, arguments: call.arguments,
      });
      const digest = await runCodingChildren({ specs: selectedTasks.map(item => item.spec),
        transport, registry, model, cwd, yolo, signal, onEvent });
      spawnRoundUsed = true;
      for (const { call } of selectedTasks) {
        emit(onEvent, { type: 'toolResult', id: call.id, name: call.name, ok: true, content: digest });
        messages.push({ role: 'tool', name: call.name, toolCallId: call.id, content: digest });
      }
    }

    const ctx = {
      cwd,
      mode,
      yolo,
      signal,
      confirm,
      readSet,
      todos,
      permissions,
      activeSkills,
      writeRequiresRead: options.writeRequiresRead !== false,
      askUser,
      onEvent,
      writtenRelPaths,
      verifierLedger: ledger,
    };

    const outcomes = await runToolsParallel(accepted.filter(call => call.name !== 'task'), registry, ctx, {
      parallel: parallelTools,
    });

    const successfulReadSignatures = new Map<string, number>();
    for (const { call, result } of outcomes) {
      if (signal?.aborted) {
        emit(onEvent, { type: 'toolKilled', id: call.id, name: call.name });
        emitDone({ cancelled: true });
        return present(false);
      }
      const content = result.ok
        ? result.content
        : `ERROR: ${result.error || result.content}${result.error && result.content && result.content !== result.error ? `\n${result.content}` : ''}`;
      // Equivalent successful reads may use either alias and different range
      // arguments while returning the same bytes. Count the delivered file
      // content, not the spelling of an otherwise redundant read request.
      const readOk = result.ok && (call.name === 'read' || call.name === 'read_file');
      const sig = readOk
        ? detector.signature('read', { path: String(call.arguments.path || '') }, content)
        : detector.signature(call.name, call.arguments, content);
      const count = detector.observe(sig);
      if (detector.shouldWarn(count)) {
        emit(onEvent, { type: 'loopWarning', signature: sig, count });
      }
      if (readOk) {
        // LoopDetector deliberately hashes only the first 4,000 result
        // characters. A changed suffix is a valid reread, not a stale loop.
        const fullReadSig = `${sig}:${createHash('sha256').update(content).digest('hex')}`;
        successfulReadSignatures.set(fullReadSig, count);
      }
      emit(onEvent, {
        type: 'toolResult',
        id: call.id,
        name: call.name,
        ok: result.ok,
        content: result.content,
        error: result.error,
      });
      if (result.ok && isWriteTool(call.name)) {
        writeOkCount += 1;
        if (!pinLocked) {
          pinLocked = true;
          model = pinModelAfterWrite(model, lastResolved);
        }
      }
      if (
        call.name === 'run_tests' ||
        (call.name === 'shell' &&
          /pytest|npm test|cargo test|go test|make test/i.test(
            String(call.arguments?.command || ''),
          ))
      ) {
        runTestsCount += 1;
      }
      messages.push({
        role: 'tool',
        name: call.name,
        toolCallId: call.id,
        content,
      });
    }
    // The warning event alone never reaches the model. After five distinct
    // turns with the same successful read result, provide one bounded hint.
    // A changed file produces a different signature; no tool is blocked.
    for (const [sig, detectorCount] of successfulReadSignatures) {
      const readTurns = (repeatedReadTurns.get(sig) || 0) + 1;
      repeatedReadTurns.set(sig, readTurns);
      if (!repeatedReadNudgeUsed && !social && !isReadOnlyMode(mode) &&
          writeOkCount === 0 && readTurns >= 5 && detector.shouldWarn(detectorCount)) {
        repeatedReadNudgeUsed = true;
        repeatedReadControlMessage = { role: 'user', content: REPEATED_READ_NUDGE };
        messages.push(repeatedReadControlMessage);
        emit(onEvent, { type: 'status', text: 'nudge: advance after repeated read' });
      }
    }
    // Empty-patch thrash: many tests/shell without a successful write → one nudge.
    if (
      options.skipRepoRepairNudge !== true &&
      !social &&
      !emptyPatchThrashNudge &&
      !isReadOnlyMode(mode) &&
      writeOkCount === 0 &&
      runTestsCount >= 2
    ) {
      emptyPatchThrashNudge = true;
      messages.push({
        role: 'user',
        content:
          'No successful apply_patch/edit yet (git diff is still empty; identical SEARCH/REPLACE and untracked-only writes do not count). Stop re-running tests. Edit tracked source with a real SEARCH/REPLACE, then re-test.',
      });
      emit(onEvent, {
        type: 'status',
        text: 'nudge: apply_patch before run_tests',
      });
    }
  }

  emit(onEvent, { type: 'status', text: 'max turns reached' });
  emitDone({ exhausted: true });
  return present(proseContinues > 0);
}

/**
 * Frozen kernel API. CLI / IDE / lab must share this stream.
 * Router never executes workspace tools (decision record).
 */
export async function* runHarness(options: {
  transport: ModelTransport;
  session: HarnessSession;
  registry: ToolRegistry;
  policy: HarnessPolicy;
  signal?: AbortSignal;
  agentsMd?: string;
  systemPrompt?: string;
  confirm?: (
    name: string,
    args: Record<string, unknown>,
  ) => Promise<boolean>;
  /** Blocks on ask_user until the terminal or IDE returns an answer. */
  askUser?: (prompt: string) => Promise<string>;
  permissions?: PermissionMemory;
  onEvent?: (e: HarnessEvent) => void;
  /** Forwarded to runAgentTurn. Omitted keeps tool_choice 'auto'. */
  toolChoice?:
    | OpenAiToolChoice
    | ((turn: number) => OpenAiToolChoice | undefined);
  /** Forwarded to runAgentTurn. Omitted keeps every registered tool visible. */
  visibleTools?: () => string[] | undefined;
  /** Forwarded to runAgentTurn. Omitted keeps the coding default (continue once). */
  continueOnProse?: boolean;
  /** Forwarded to runAgentTurn. Omitted keeps the coding doer inject. */
  proseNudge?: string;
  /** Forwarded to runAgentTurn. Omitted keeps the coding default of one nudge. */
  proseContinueLimit?: number;
  /** Forwarded to runAgentTurn. Omitted keeps a prose `done` line terminal. */
  honorStructuredDone?: boolean;
}): AsyncGenerator<HarnessEvent, HarnessSession, void> {
  const queue: HarnessEvent[] = [];
  let done = false;
  const push = (e: HarnessEvent) => {
    if (e.type === 'status') {
      const m = /^auto → (\S+) think=(\S+)/.exec(e.text);
      if (m) options.session.model = m[1]!;
    }
    queue.push(e);
    options.onEvent?.(e);
  };

  const readSet = new Set(options.session.readSet);
  if (!options.session.skillBodies) options.session.skillBodies = [];
  const todos = options.session.todos.slice();
  const mode = options.policy.mode;
  const yolo = Boolean(options.policy.yolo);
  const detector = new LoopDetector({
    window: options.policy.loopWindow ?? 20,
    threshold: options.policy.loopThreshold ?? 5,
  });

  let settledDone = false;
  const wrappedPush = (e: HarnessEvent) => {
    if (e.type === 'done') settledDone = true;
    push(e);
  };

  const runPromise = runAgentTurn({
    transport: options.transport,
    registry: options.registry,
    model: options.session.model,
    mode,
    thinking: options.policy.thinking,
    userPinnedThink: options.policy.userPinnedThink,
    recommendModel: options.policy.recommendModel,
    messages: options.session.messages,
    cwd: options.session.cwd,
    yolo,
    maxTurns: options.policy.maxTurns,
    signal: options.signal,
    agentsMd: options.agentsMd,
    systemPrompt: options.systemPrompt,
    todos,
    readSet,
    parallelTools: options.policy.parallelTools !== false,
    writeRequiresRead: options.policy.writeRequiresRead !== false,
    loopDetector: detector,
    permissions: options.permissions,
    confirm: options.confirm,
    askUser: options.askUser,
    onEvent: wrappedPush,
    allowCodingSpawn: options.policy.codingSpawn !== false,
    skillBodies: options.session.skillBodies,
    compactAtTokens: options.policy.compactAtTokens,
    toolChoice: options.toolChoice,
    visibleTools: options.visibleTools,
    continueOnProse: options.continueOnProse,
    proseNudge: options.proseNudge,
    proseContinueLimit: options.proseContinueLimit,
    honorStructuredDone: options.honorStructuredDone,
    skipRepoRepairNudge: options.policy.repoRepairNudges === false,
  })
    .then((messages) => messages)
    .catch(() => {
      if (!settledDone) {
        push({ type: 'done', reason: 'failed' });
        settledDone = true;
      }
      return null;
    })
    .finally(() => {
      done = true;
    });

  while (!done || queue.length) {
    if (queue.length) {
      yield queue.shift()!;
      continue;
    }
    await new Promise((r) => setTimeout(r, 5));
  }

  const messages = await runPromise;
  if (messages) {
    options.session.messages = messages.filter((m) => m.role !== 'system');
  }
  options.session.tick += 1;
  options.session.readSet = [...readSet];
  options.session.todos = todos;
  return options.session;
}

export { normalizeMode, isReadOnlyMode };
