import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import fg from 'fast-glob';
import ignore from 'ignore';
import {
  applySearchReplace,
  applyEditCascade,
  gitReset,
  gitSnapshot,
  isHarnessUnlockStubChange,
  isTrackedRepoDiff,
  rejectUnifiedDiff,
  type GitSnapshot,
} from './gitTxn';
import { KillRegistry, spawnBashGroup } from './kill';
import { PermissionMemory } from './permissions';
import { authorizeTool, isVerifierCommand } from './policy';
import {
  bareUnifiedHunkToSrHunks,
  looksLikeBareUnifiedHunk,
  parseSrHunks,
} from './parseSr';
import {
  codexPatchToSrHunks,
  looksLikeCodexPatch,
  pathFromCodexPatch,
} from './codexPatch';
import { resolveSafe } from './paths';
import { VerificationLedger } from './disposition';

import {
  childMayUseTool,
  killTaskAgent,
  spawnTaskAgent,
  type TaskKind,
} from './taskAgent';
import { appendDiagnostics, diagnosticsForFile } from './fileDiagnostics';
import {
  attachSkillBody,
  formatActivatedSkill,
  loadSkills,
  readNapkin,
  writeNapkin,
} from './skills';
import { applyTodoWrite } from './todos';
import { writeDropInSkillFromToolArgs } from './skillFile';
import type { ToolRegistry } from './registry';
import type { ToolCallResult, ToolExecutionContext } from './types';

const MAX_READ = 200_000;
const MAX_GREP_HITS = 80;
const MAX_SHELL_OUT = 200_000;

/** Module-level snapshot for git_reset after git_snapshot. */
const snapshots = new Map<string, GitSnapshot>();
export const defaultKillRegistry = new KillRegistry();

function noteWrite(ctx: ToolExecutionContext, abs: string): void {
  if (!ctx.writtenRelPaths) return;
  ctx.writtenRelPaths.add(path.relative(ctx.cwd, abs).replace(/\\/g, '/'));
}

async function wrote(
  ctx: ToolExecutionContext,
  abs: string,
  summary: string,
): Promise<ToolCallResult> {
  const rel = path.relative(ctx.cwd, abs).replace(/\\/g, '/');
  // Empty-patch gate: untracked-only writes never unlock run_tests (SWE N=5c).
  const unlocks = await isTrackedRepoDiff(ctx.cwd, rel);
  if (unlocks) {
    noteWrite(ctx, abs);
  }
  const note = unlocks
    ? summary
    : `${summary} (untracked/no git-diff — does not unlock run_tests)`;
  try {
    const hits = await diagnosticsForFile(ctx.cwd, rel);
    return ok(appendDiagnostics(note, hits));
  } catch {
    return ok(note);
  }
}

function noteVerifier(
  ctx: ToolExecutionContext,
  command: string,
  result: ToolCallResult,
): void {
  if (!isVerifierCommand(command)) return;
  if (!ctx.verifierLedger) ctx.verifierLedger = new VerificationLedger();
  ctx.verifierLedger.note({
    command,
    ok: result.ok,
    exit: result.error,
    at: Date.now(),
  });
}

async function loadIgnore(cwd: string) {
  const ig = ignore();
  ig.add(['.git/', 'node_modules/', 'dist/', 'build/', '.venv/', 'venv/']);
  for (const name of ['.gitignore', '.spockifyignore']) {
    try {
      const text = await fs.readFile(path.join(cwd, name), 'utf8');
      ig.add(text);
    } catch {
      /* missing */
    }
  }
  return ig;
}

function ok(content: string, extra?: Partial<ToolCallResult>): ToolCallResult {
  return { ok: true, content, ...extra };
}

function fail(error: string, extra?: Partial<ToolCallResult>): ToolCallResult {
  return { ok: false, content: '', error, ...extra };
}

/** Prefer work/.venv over host conda for SWE local verification. */
export function defaultRunTestsCommand(cwd: string): string {
  const venvPy = path.join(cwd, '.venv', 'bin', 'python');
  const runtests = path.join(cwd, 'tests', 'runtests.py');
  if (fsSync.existsSync(venvPy) && fsSync.existsSync(runtests)) {
    return `${venvPy} tests/runtests.py --verbosity 1 --settings=test_sqlite --parallel 1`;
  }
  if (fsSync.existsSync(venvPy)) {
    return `${venvPy} -m pytest -q`;
  }
  return 'pytest -q';
}

/** Rewrite bare pytest / python -m pytest onto repo .venv when present. */
export function preferVenvTestCommand(cwd: string, command: string): string {
  const trimmed = command.trim();
  if (!trimmed) return defaultRunTestsCommand(cwd);
  const venvPy = path.join(cwd, '.venv', 'bin', 'python');
  if (!fsSync.existsSync(venvPy)) return trimmed;
  if (/^pytest(\s|$)/i.test(trimmed)) {
    return `${venvPy} -m ${trimmed}`;
  }
  if (/^python[0-9.]*\s+-m\s+pytest\b/i.test(trimmed)) {
    return trimmed.replace(/^python[0-9.]*/i, venvPy);
  }
  if (/^python[0-9.]*\s+tests\/runtests\.py\b/i.test(trimmed)) {
    return trimmed.replace(/^python[0-9.]*/i, venvPy);
  }
  if (/^tests\/runtests\.py\b/i.test(trimmed)) {
    return `${venvPy} ${trimmed}`;
  }
  return trimmed;
}

/** Write guard: path must appear in the last K reads (default 3). */
export const READ_SET_K = 3;

/** Record a read; keep only the last READ_SET_K paths (insertion-ordered Set). */
export function noteReadPath(
  readSet: Set<string>,
  rel: string,
  k: number = READ_SET_K,
): void {
  const p = rel.replace(/\\/g, '/');
  readSet.delete(p);
  readSet.add(p);
  while (readSet.size > k) {
    const oldest = readSet.values().next().value as string | undefined;
    if (oldest == null) break;
    readSet.delete(oldest);
  }
}

function noteRead(ctx: ToolExecutionContext, rel: string): void {
  if (!ctx.readSet) return;
  noteReadPath(ctx.readSet, rel);
}

/** Prefer `path`; accept common aliases; recover from Codex Update File line. */
export function resolveApplyPatchPath(
  args: Record<string, unknown>,
): string {
  for (const key of ['path', 'file', 'filepath', 'file_path', 'target'] as const) {
    const v = args[key];
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  const patch = typeof args.patch === 'string' ? args.patch : '';
  if (patch) {
    const fromCodex = pathFromCodexPatch(patch);
    if (fromCodex) return fromCodex;
  }
  return '';
}

export function registerHarnessTools(registry: ToolRegistry): void {
  registry.register(
    {
      name: 'read_file',
      description:
        'Read a UTF-8 text file under the workspace (optional offset/limit lines). Prefer over unbounded cat.',
      mutates: false,
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Relative path' },
          offset: { type: 'integer', description: '1-based start line' },
          limit: { type: 'integer', description: 'Max lines' },
          start: { type: 'integer', description: 'Alias for offset' },
          end: { type: 'integer', description: 'Inclusive end line' },
          line_start: { type: 'integer', description: 'Alias for offset' },
          line_end: { type: 'integer', description: 'Alias for end' },
          start_line: { type: 'integer', description: 'Alias for offset' },
          end_line: { type: 'integer', description: 'Alias for end' },
        },
        required: ['path'],
      },
    },
    async (args, ctx) => {
      try {
        const rel = String(args.path || '');
        const abs = await resolveSafe(ctx.cwd, rel);
        const raw = await fs.readFile(abs, 'utf8');
        const lines = raw.split(/\r?\n/);
        const asLine = (v: unknown): number | undefined => {
          if (typeof v === 'number' && Number.isFinite(v) && v > 0) return Math.floor(v);
          if (typeof v === 'string' && /^\d+$/.test(v.trim())) {
            const n = Number(v.trim());
            if (n > 0) return n;
          }
          return undefined;
        };
        let offset =
          asLine(args.offset) ??
          asLine(args.start) ??
          asLine(args.line_start) ??
          asLine(args.start_line) ??
          asLine(args.line) ??
          1;
        let limit = asLine(args.limit) ?? lines.length;
        const end =
          asLine(args.end) ?? asLine(args.line_end) ?? asLine(args.end_line);
        if (end != null && end >= offset) {
          limit = end - offset + 1;
        }
        const slice = lines.slice(offset - 1, offset - 1 + limit);
        const numbered = slice
          .map((l, i) => `${String(offset + i).padStart(6)}|${l}`)
          .join('\n');
        const body =
          numbered.length > MAX_READ
            ? numbered.slice(0, MAX_READ) + '\n… truncated'
            : numbered;
        noteRead(ctx, path.relative(ctx.cwd, abs));
        return ok(body || '(empty)');
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }
    },
  );

  // OpenCode-shaped alias
  registry.register(
    {
      name: 'read',
      description: 'Alias for read_file (path + optional start/end lines).',
      mutates: false,
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          offset: { type: 'integer' },
          limit: { type: 'integer' },
          start: { type: 'integer' },
          end: { type: 'integer' },
        },
        required: ['path'],
      },
    },
    async (args, ctx) => registry.call('read_file', args, ctx),
  );

  registry.register(
    {
      name: 'write_file',
      description:
        'Write full file contents (creates parents). Prefer apply_patch/edit_file for edits. Requires prior read of existing paths.',
      mutates: true,
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          content: { type: 'string' },
        },
        required: ['path', 'content'],
      },
    },
    async (args, ctx) => {
      try {
        const rel = String(args.path || '');
        const abs = await resolveSafe(ctx.cwd, rel);
        let exists = false;
        try {
          await fs.access(abs);
          exists = true;
        } catch {
          exists = false;
        }
        if (exists && ctx.writeRequiresRead !== false && ctx.readSet) {
          const norm = path.relative(ctx.cwd, abs).replace(/\\/g, '/');
          const relN = rel.replace(/\\/g, '/');
          if (!ctx.readSet.has(norm) && !ctx.readSet.has(relN)) {
            return fail('READ_REQUIRED: read path in last turns before write_file', {
              failObject: { code: 'READ_REQUIRED', path: norm },
            });
          }
        }
        const next = String(args.content ?? '');
        if (exists) {
          const prev = await fs.readFile(abs, 'utf8');
          if (prev === next) {
            return fail(
              'noop write_file: content unchanged — does not count as a successful write',
            );
          }
          if (isHarnessUnlockStubChange(prev, next)) {
            return fail(
              'harness-unlock stub rejected: do not add _noop()/pass stubs to unlock tests; edit the real bug',
            );
          }
        }
        await fs.mkdir(path.dirname(abs), { recursive: true });
        await fs.writeFile(abs, next, 'utf8');
        return wrote(ctx, abs, `Wrote ${path.relative(ctx.cwd, abs)}`);
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }
    },
  );

  registry.register(
    {
      name: 'edit_file',
      description:
        'Replace old_string with new_string (exact, then whitespace-normalized).',
      mutates: true,
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          old_string: { type: 'string' },
          new_string: { type: 'string' },
          replace_all: { type: 'boolean' },
        },
        required: ['path', 'old_string', 'new_string'],
      },
    },
    async (args, ctx) => {
      try {
        const abs = await resolveSafe(ctx.cwd, String(args.path || ''));
        const oldS = String(args.old_string ?? '');
        const newS = String(args.new_string ?? '');
        if (!oldS) return fail('old_string required');
        if (oldS === newS) {
          return fail(
            'noop edit_file: old_string identical to new_string — does not count as a successful write',
          );
        }
        const original = await fs.readFile(abs, 'utf8');
        let text = original;
        const rel = path.relative(ctx.cwd, abs).replace(/\\/g, '/');
        const justRead = Boolean(ctx.readSet?.has(rel));
        let layerNote = '';
        if (args.replace_all) {
          if (text.includes(oldS)) {
            text = text.split(oldS).join(newS);
          } else {
            const one = applyEditCascade(text, oldS, newS, { justRead });
            if (!one.ok) return fail(one.error);
            text = one.text;
            layerNote = ` (cascade L${one.layer})`;
          }
        } else {
          const one = applyEditCascade(text, oldS, newS, { justRead });
          if (!one.ok) return fail(one.error);
          text = one.text;
          layerNote = ` (cascade L${one.layer})`;
        }
        if (text === original) {
          return fail(
            'noop edit_file: file content unchanged — does not count as a successful write',
          );
        }
        if (isHarnessUnlockStubChange(original, text)) {
          return fail(
            'harness-unlock stub rejected: do not add _noop()/pass stubs to unlock tests; edit the real bug',
          );
        }
        await fs.writeFile(abs, text, 'utf8');
        return wrote(
          ctx,
          abs,
          `Edited ${path.relative(ctx.cwd, abs)}${layerNote}`,
        );
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }
    },
  );

  registry.register(
    {
      name: 'apply_patch',
      description:
        'Apply SEARCH/REPLACE hunks, a Codex Begin Patch body, or a bare hunk to one file. Rejects git unified diffs. Supply path (or a supported alias), unless the Codex body names the file.',
      mutates: true,
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          file: { type: 'string', description: 'Alias for path' },
          filepath: { type: 'string', description: 'Alias for path' },
          file_path: { type: 'string', description: 'Alias for path' },
          target: { type: 'string', description: 'Alias for path' },
          patch: { type: 'string', description: 'SEARCH\\n...\\nREPLACE\\n...' },
          search: { type: 'string' },
          replace: { type: 'string' },
        },
        // The executor resolves aliases or a path embedded in a Codex body.
        // Requiring `path` here would contradict supported invocation forms.
      },
    },
    async (args, ctx) => {
      try {
        // Alias recovery: models often send file/filepath instead of path
        // (historical sqlfluff harness-SWE cards logged many "path required").
        const rel = resolveApplyPatchPath(args);
        if (!rel) return fail('path required');
        const abs = await resolveSafe(ctx.cwd, rel);
        const patchBody =
          typeof args.patch === 'string'
            ? args.patch
            : typeof args.search === 'string'
              ? `SEARCH\n${args.search}\nREPLACE\n${args.replace ?? ''}`
              : '';
        if (!patchBody.trim()) return fail('patch or search/replace required');
        // Codex Begin Patch bodies are not git unified diffs; allow them through.
        if (!looksLikeCodexPatch(patchBody)) {
          const rej = rejectUnifiedDiff(patchBody);
          if (rej) return fail(rej);
        }
        const original = await fs.readFile(abs, 'utf8');
        let text = original;
        const parsed = parseSrHunks(patchBody);
        const hunks = parsed.hunks.slice();
        if (!hunks.length && typeof args.search === 'string') {
          hunks.push({
            search: String(args.search),
            replace: String(args.replace ?? ''),
          });
        }
        if (!hunks.length && looksLikeCodexPatch(patchBody)) {
          const converted = codexPatchToSrHunks(patchBody);
          if (converted.error && !converted.hunks.length) {
            return fail(converted.error);
          }
          hunks.push(...converted.hunks);
        }
        // Bare `@@ -l,s +l,s @@` hunk body (no Codex wrapper, no `--- a/`
        // file header — those stay rejected by rejectUnifiedDiff above).
        if (!hunks.length && looksLikeBareUnifiedHunk(patchBody)) {
          const converted = bareUnifiedHunkToSrHunks(patchBody);
          if (converted.error && !converted.hunks.length) {
            return fail(converted.error);
          }
          hunks.push(...converted.hunks);
        }
        if (!hunks.length) {
          return fail(parsed.error || 'no SEARCH/REPLACE hunks found');
        }
        for (const h of hunks) {
          if (h.search === h.replace) {
            return fail(
              'noop apply_patch: identical SEARCH/REPLACE — does not count as a successful write',
            );
          }
        }
        const layers: number[] = [];
        for (const h of hunks) {
          const r = applySearchReplace(text, h.search, h.replace);
          if (!r.ok) return fail(r.error);
          text = r.text;
          layers.push(r.layer);
        }
        if (text === original) {
          return fail(
            'noop apply_patch: file content unchanged — does not count as a successful write',
          );
        }
        if (isHarnessUnlockStubChange(original, text)) {
          return fail(
            'harness-unlock stub rejected: do not add _noop()/pass stubs to unlock tests; edit the real bug',
          );
        }
        await fs.writeFile(abs, text, 'utf8');
        return wrote(
          ctx,
          abs,
          `apply_patch ok ${path.relative(ctx.cwd, abs)} (${hunks.length} hunks; cascade L${layers.join(',')})`,
        );
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }
    },
  );

  registry.register(
    {
      name: 'read_diagnostics',
      description:
        'Parse diagnostics for paths, or for files written this session. ' +
        'Edit results already include these when a file does not parse.',
      mutates: false,
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          paths: { type: 'array', items: { type: 'string' } },
        },
      },
    },
    async (args, ctx) => {
      const listed: string[] = [];
      if (typeof args.path === 'string' && args.path.trim()) listed.push(args.path.trim());
      if (Array.isArray(args.paths)) {
        for (const item of args.paths) {
          if (typeof item === 'string' && item.trim()) listed.push(item.trim());
        }
      }
      const rels = listed.length
        ? listed
        : ctx.writtenRelPaths
          ? [...ctx.writtenRelPaths]
          : [];
      if (!rels.length) return ok('No diagnostics.');
      const hits = [];
      for (const rel of rels.slice(0, 20)) {
        hits.push(...(await diagnosticsForFile(ctx.cwd, rel)));
      }
      if (!hits.length) return ok('No diagnostics.');
      return ok(hits.map((hit) => `${hit.path}: ${hit.message}`).join('\n'));
    },
  );

  registry.register(
    {
      name: 'glob_file_search',
      description: 'Find files by glob pattern under the workspace.',
      mutates: false,
      parameters: {
        type: 'object',
        properties: {
          pattern: { type: 'string', description: 'e.g. **/*.ts' },
          path: { type: 'string', description: 'Subdirectory' },
        },
        required: ['pattern'],
      },
    },
    async (args, ctx) => {
      try {
        const base = await resolveSafe(ctx.cwd, String(args.path || '.'));
        const ig = await loadIgnore(ctx.cwd);
        const hits = await fg(String(args.pattern || '**/*'), {
          cwd: base,
          onlyFiles: true,
          dot: false,
          absolute: false,
          suppressErrors: true,
        });
        const filtered = hits
          .filter((h) => !ig.ignores(h))
          .slice(0, 200)
          .map((h) => path.relative(ctx.cwd, path.join(base, h)));
        return ok(filtered.join('\n') || '(no matches)');
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }
    },
  );

  registry.register(
    {
      name: 'glob',
      description: 'Alias for glob_file_search.',
      mutates: false,
      parameters: {
        type: 'object',
        properties: {
          pattern: { type: 'string' },
          path: { type: 'string' },
        },
        required: ['pattern'],
      },
    },
    async (args, ctx) => registry.call('glob_file_search', args, ctx),
  );

  registry.register(
    {
      name: 'grep',
      description: 'Search file contents with a regex (ripgrep if available, else Node).',
      mutates: false,
      parameters: {
        type: 'object',
        properties: {
          pattern: { type: 'string' },
          path: { type: 'string' },
          glob: { type: 'string' },
          case_insensitive: { type: 'boolean' },
        },
        required: ['pattern'],
      },
    },
    async (args, ctx) => runGrep(args, ctx),
  );

  const shellParams = {
    type: 'object' as const,
    properties: {
      command: { type: 'string' },
      timeout_ms: { type: 'integer' },
    },
    required: ['command'],
  };

  const executeShell: import('./types').ToolExecutor = async (args, ctx) => {
    const command = String(args.command || '');
    if (!command.trim()) return fail('command required');
    if (
      process.env.SPOCKIFY_ALLOW_TEST_BEFORE_WRITE !== '1' &&
      !(ctx.writtenRelPaths && ctx.writtenRelPaths.size > 0) &&
      /\b(pytest|npm test|cargo test|go test|make test|tox)\b/i.test(command)
    ) {
      return fail(
        'test shell blocked: no tracked/repo-diff write yet this session. Edit tracked source (git-diff visible), then re-test.',
      );
    }
    const decision = authorizeTool({ tool: 'shell', args: { command } });
    if (decision.action === 'deny') {
      return fail(decision.reason);
    }
    if (decision.action === 'ask' && !ctx.yolo) {
      const granted = ctx.permissions?.allows('shell', { command });
      if (!granted && ctx.confirm) {
        const okUser = await ctx.confirm('shell', { command });
        if (!okUser) return fail('User denied tool');
        ctx.permissions?.remember('shell', { command });
      } else if (!granted && !ctx.confirm) {
        return fail('shell requires confirm or session grant');
      }
    } else if (decision.action === 'ask' && ctx.yolo && ctx.yoloGrants === 'none') {
      return fail('yoloGrants=none blocks ask-class shell');
    }
    const timeout =
      typeof args.timeout_ms === 'number' && args.timeout_ms > 0
        ? args.timeout_ms
        : 300_000;
    const result = await runShell(command, ctx.cwd, timeout, ctx.signal);
    noteVerifier(ctx, command, result);
    return result;
  };

  registry.register(
    {
      name: 'shell',
      description:
        'Execute a shell command in the workspace (bash -lc). Sandboxed by cwd; plan mode blocks this.',
      mutates: true,
      parameters: shellParams,
    },
    executeShell,
  );

  registry.register(
    {
      name: 'bash',
      description: 'Alias for shell.',
      mutates: true,
      parameters: shellParams,
    },
    executeShell,
  );

  registry.register(
    {
      name: 'run_tests',
      description:
        'Run pytest or a custom command; returns fail-object JSON on red.',
      mutates: true,
      parameters: {
        type: 'object',
        properties: {
          command: {
            type: 'string',
            description: 'Default: pytest -q',
          },
          timeout_ms: { type: 'integer' },
        },
      },
    },
    async (args, ctx) => {
      const raw = String(args.command || '').trim();
      const command = preferVenvTestCommand(
        ctx.cwd,
        raw || defaultRunTestsCommand(ctx.cwd),
      );
      // Empty-patch thrash guard (SWE N=5): require a successful write first.
      if (
        process.env.SPOCKIFY_ALLOW_TEST_BEFORE_WRITE !== '1' &&
        !(ctx.writtenRelPaths && ctx.writtenRelPaths.size > 0)
      ) {
        return fail(
          'run_tests blocked: no tracked/repo-diff write yet this session. Edit tracked source (git-diff visible), then re-test.',
        );
      }
      const decision = authorizeTool({
        tool: 'run_tests',
        args: { command },
      });
      if (decision.action === 'deny') {
        return fail(decision.reason);
      }
      if (decision.action === 'ask' && !ctx.yolo) {
        const granted = ctx.permissions?.allows('shell', { command });
        if (!granted && ctx.confirm) {
          const okUser = await ctx.confirm('shell', { command });
          if (!okUser) return fail('User denied tool');
          ctx.permissions?.remember('shell', { command });
        } else if (!granted && !ctx.confirm) {
          return fail('run_tests requires confirm or session grant');
        }
      } else if (
        decision.action === 'ask' &&
        ctx.yolo &&
        ctx.yoloGrants === 'none'
      ) {
        return fail('yoloGrants=none blocks ask-class run_tests');
      }
      const timeout =
        typeof args.timeout_ms === 'number' && args.timeout_ms > 0
          ? args.timeout_ms
          : 300_000;
      const result = await runShell(command, ctx.cwd, timeout, ctx.signal);
      noteVerifier(ctx, command, result);
      if (result.ok) return result;
      const failObject = {
        schema: 'fail-object.v1',
        command,
        exit: result.error || 'nonzero',
        stdout_tail: (result.content || '').slice(-4000),
        cwd: ctx.cwd,
      };
      return {
        ok: false,
        content: JSON.stringify(failObject, null, 2),
        error: 'tests_failed',
        failObject,
      };
    },
  );

  registry.register(
    {
      name: 'git_snapshot',
      description: 'Record HEAD before first WRITE; used by git_reset on red.',
      mutates: false,
      parameters: { type: 'object', properties: {} },
    },
    async (_args, ctx) => {
      const snap = await gitSnapshot(ctx.cwd);
      if (!snap) return fail('not a git repo');
      snapshots.set(ctx.cwd, snap);
      return ok(
        JSON.stringify({
          head: snap.head,
          dirty_before: snap.dirtyBefore,
        }),
      );
    },
  );

  registry.register(
    {
      name: 'git_reset',
      description: 'reset --hard to last git_snapshot (refuses if dirty at snapshot).',
      mutates: true,
      parameters: { type: 'object', properties: {} },
    },
    async (_args, ctx) => {
      const snap = snapshots.get(ctx.cwd);
      if (!snap) return fail('no snapshot; call git_snapshot first');
      const writes = ctx.writtenRelPaths ? [...ctx.writtenRelPaths] : [];
      const r = await gitReset(snap, writes);
      return r.ok ? ok(r.message) : fail(r.message);
    },
  );

  registry.register(
    {
      name: 'todowrite',
      description: 'Durable task list that survives compact.',
      mutates: false,
      parameters: {
        type: 'object',
        properties: {
          todos: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                content: { type: 'string' },
                status: { type: 'string' },
              },
            },
          },
          merge: { type: 'boolean' },
        },
        required: ['todos'],
      },
    },
    async (args, ctx) => {
      const applied = applyTodoWrite(ctx.todos, args);
      if (!applied.ok) return fail(applied.error);
      return ok(JSON.stringify(applied.todos, null, 2));
    },
  );

  registry.register(
    {
      name: 'todo',
      description: 'Alias for todowrite.',
      mutates: false,
      parameters: {
        type: 'object',
        properties: {
          todos: { type: 'array' },
          merge: { type: 'boolean' },
        },
        required: ['todos'],
      },
    },
    async (args, ctx) => registry.call('todowrite', args, ctx),
  );

  registry.register(
    {
      name: 'ask_user',
      description: 'Ask the user a clarifying question (surfaces as askUser event).',
      mutates: false,
      parameters: {
        type: 'object',
        properties: { prompt: { type: 'string' } },
        required: ['prompt'],
      },
    },
    async (args, ctx) => {
      const prompt = String(args.prompt || '');
      ctx.onEvent?.({ type: 'askUser', prompt });
      if (ctx.askUser) {
        const answer = await ctx.askUser(prompt);
        return ok(answer);
      }
      return ok('(ask_user queued; no interactive bridge)');
    },
  );

  registry.register(
    {
      name: 'task',
      description:
        'Spawn a typed TaskAgent (explore|bash|general). Children cannot nest task.',
      mutates: true,
      parameters: {
        type: 'object',
        properties: {
          kind: { type: 'string', description: 'explore|bash|general' },
          prompt: { type: 'string' },
          command: { type: 'string', description: 'For kind=bash' },
        },
        required: ['kind'],
      },
    },
    async (args, ctx) => {
      const kind = String(args.kind || 'general') as TaskKind;
      if (!['explore', 'bash', 'general'].includes(kind)) {
        return fail('kind must be explore|bash|general');
      }
      const handle = spawnTaskAgent(kind);
      ctx.onEvent?.({ type: 'taskSpawn', id: handle.id, kind });
      try {
        if (kind === 'bash') {
          const command = String(args.command || args.prompt || 'true');
          if (!childMayUseTool(kind, 'shell')) return fail('shell not in subset');
          const r = await registry.call('shell', { command }, ctx);
          ctx.onEvent?.({ type: 'taskDone', id: handle.id });
          return r;
        }
        // explore/general: return subset contract (full nested loop is Phase 4+)
        ctx.onEvent?.({ type: 'taskDone', id: handle.id });
        return ok(
          JSON.stringify({
            id: handle.id,
            kind,
            prompt: String(args.prompt || ''),
            tools: [...(kind === 'explore'
              ? ['read', 'grep', 'glob']
              : ['read', 'grep', 'glob', 'shell', 'apply_patch'])],
            note: 'task agent spawned; nested runHarness deferred to client',
          }),
        );
      } finally {
        killTaskAgent(handle);
      }
    },
  );

  registry.register(
    {
      name: 'checkpoint',
      description: 'Git snapshot alias (shadow/keep checkpoint).',
      mutates: false,
      parameters: { type: 'object', properties: {} },
    },
    async (args, ctx) => registry.call('git_snapshot', args, ctx),
  );

  registry.register(
    {
      name: 'create_skill',
      description:
        'Create a drop-in skill at <cwd>/.spockify/skills/<id>/SKILL.md. ' +
        'Arguments: id, title, body (markdown playbook); optional category, tags, replace. ' +
        'Use this instead of write_file when creating a skill. ' +
        'Refuses slashes, .., a .skill.md name, and a parameters schema. ' +
        'Does not overwrite unless replace is true. Not auto-attached.',
      mutates: true,
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'Folder name. No slashes or ..' },
          title: { type: 'string' },
          category: { type: 'string' },
          tags: {
            type: 'array',
            items: { type: 'string' },
            description: 'Optional tags',
          },
          body: { type: 'string', description: 'Markdown playbook' },
          replace: { type: 'boolean', description: 'Overwrite an existing SKILL.md' },
        },
        required: ['id', 'title', 'body'],
      },
    },
    async (args, ctx) => {
      try {
        const written = writeDropInSkillFromToolArgs(ctx.cwd, args);
        return ok(`${written.path}\n${written.note}`);
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }
    },
  );

  registry.register(
    {
      name: 'list_skills',
      description:
        'List skills under .spockify/skills (<id>/SKILL.md or flat <id>.md).',
      mutates: false,
      parameters: {
        type: 'object',
        properties: { dir: { type: 'string' } },
      },
    },
    async (args, ctx) => {
      const dir = String(
        args.dir || path.join(ctx.cwd, '.spockify', 'skills'),
      );
      const skills = await loadSkills(dir);
      return ok(
        skills.map((s) => `${s.id}: ${s.title}`).join('\n') || '(no skills)',
      );
    },
  );

  registry.register(
    {
      name: 'activate_skill',
      description: 'Load a skill body into the session active set.',
      mutates: false,
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          dir: { type: 'string' },
        },
        required: ['id'],
      },
    },
    async (args, ctx) => {
      const dir = String(
        args.dir || path.join(ctx.cwd, '.spockify', 'skills'),
      );
      const skills = await loadSkills(dir);
      const hit = skills.find((s) => s.id === String(args.id));
      if (!hit) return fail(`skill not found: ${args.id}`);
      const attached = attachSkillBody(ctx.activeSkills, hit.body);
      if (!attached.ok) return fail(attached.error);
      if (attached.already) return ok(`already active: ${hit.id}`);
      return ok(formatActivatedSkill(hit.id, hit.title, hit.body));
    },
  );

  registry.register(
    {
      name: 'napkin',
      description: 'Read/write .spockify/napkin.md (no Wichy notebook.db).',
      mutates: true,
      parameters: {
        type: 'object',
        properties: {
          text: { type: 'string', description: 'If set, overwrite napkin' },
        },
      },
    },
    async (args, ctx) => {
      if (typeof args.text === 'string') {
        const p = await writeNapkin(ctx.cwd, args.text);
        return ok(`wrote ${p}`);
      }
      return ok((await readNapkin(ctx.cwd)) || '(empty napkin)');
    },
  );

  registry.register(
    {
      name: 'grant',
      description: 'Add a session grant pattern (e.g. "bash npm *"). Host-only.',
      mutates: true,
      hostOnly: true,
      parameters: {
        type: 'object',
        properties: { pattern: { type: 'string' } },
        required: ['pattern'],
      },
    },
    async (args, ctx) => {
      if (!ctx.permissions) ctx.permissions = new PermissionMemory();
      ctx.permissions.grant(String(args.pattern || ''));
      return ok(JSON.stringify(ctx.permissions.list(), null, 2));
    },
  );

  registry.register(
    {
      name: 'revoke',
      description: 'Revoke all session grants. Host-only.',
      mutates: true,
      hostOnly: true,
      parameters: { type: 'object', properties: {} },
    },
    async (_args, ctx) => {
      ctx.permissions?.revokeAll();
      return ok('grants revoked');
    },
  );
}

/** Back-compat name used by CLI. */
export const registerCliTools = registerHarnessTools;

async function runGrep(
  args: Record<string, unknown>,
  ctx: ToolExecutionContext,
): Promise<ToolCallResult> {
  const pattern = String(args.pattern || '');
  if (!pattern) return fail('pattern required');
  const searchRoot = await resolveSafe(ctx.cwd, String(args.path || '.'));
  const glob = typeof args.glob === 'string' ? args.glob : undefined;
  const ci = Boolean(args.case_insensitive);

  const rgArgs = ['-n', '--no-heading', '--color', 'never', '-m', '20'];
  if (ci) rgArgs.push('-i');
  if (glob) rgArgs.push('--glob', glob);
  rgArgs.push('--', pattern, searchRoot);

  const rg = await runShellCapture('rg', rgArgs, ctx.cwd, 60_000, ctx.signal);
  if (rg.started) {
    if (rg.code === 0 || rg.code === 1) {
      const text = (rg.stdout || '(no matches)').slice(0, MAX_GREP_HITS * 200);
      return ok(text);
    }
    if (!/ENOENT|not found/i.test(rg.stderr)) {
      return fail(rg.stderr || `rg exit ${rg.code}`);
    }
  }

  try {
    const ig = await loadIgnore(ctx.cwd);
    const files = await fg(glob || '**/*', {
      cwd: searchRoot,
      onlyFiles: true,
      absolute: true,
      suppressErrors: true,
    });
    const re = new RegExp(pattern, ci ? 'i' : undefined);
    const lines: string[] = [];
    for (const abs of files) {
      const rel = path.relative(ctx.cwd, abs);
      if (ig.ignores(rel)) continue;
      let text: string;
      try {
        text = await fs.readFile(abs, 'utf8');
      } catch {
        continue;
      }
      const fileLines = text.split(/\r?\n/);
      for (let i = 0; i < fileLines.length; i++) {
        if (re.test(fileLines[i]!)) {
          lines.push(`${rel}:${i + 1}:${fileLines[i]}`);
          if (lines.length >= MAX_GREP_HITS) {
            return ok(lines.join('\n') + '\n… truncated');
          }
        }
      }
    }
    return ok(lines.join('\n') || '(no matches)');
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err));
  }
}

function runShell(
  command: string,
  cwd: string,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<ToolCallResult> {
  return new Promise((resolve) => {
    const child = spawnBashGroup(command, cwd);
    const id = `shell_${randomUUID()}`;
    defaultKillRegistry.track(id, child);
    let out = '';
    let err = '';
    const onAbort = () => {
      defaultKillRegistry.kill(id, 'SIGTERM');
      setTimeout(() => defaultKillRegistry.kill(id, 'SIGKILL'), 2000);
    };
    signal?.addEventListener('abort', onAbort);
    const timer = setTimeout(() => {
      defaultKillRegistry.kill(id, 'SIGKILL');
    }, timeoutMs);
    child.stdout?.on('data', (b: Buffer) => {
      out += b.toString('utf8');
      if (out.length > MAX_SHELL_OUT) out = out.slice(0, MAX_SHELL_OUT);
    });
    child.stderr?.on('data', (b: Buffer) => {
      err += b.toString('utf8');
      if (err.length > MAX_SHELL_OUT) err = err.slice(0, MAX_SHELL_OUT);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      defaultKillRegistry.untrack(id);
      const body = [
        `exit ${code ?? '?'}`,
        out ? `stdout:\n${out}` : '',
        err ? `stderr:\n${err}` : '',
      ]
        .filter(Boolean)
        .join('\n');
      resolve({
        ok: (code ?? 1) === 0,
        content: body,
        error: code ? `exit ${code}` : undefined,
      });
    });
    child.on('error', (e) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      defaultKillRegistry.untrack(id);
      resolve(fail(e.message));
    });
  });
}

function runShellCapture(
  cmd: string,
  args: string[],
  cwd: string,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<{ started: boolean; code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let started = true;
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    const onAbort = () => child.kill('SIGTERM');
    signal?.addEventListener('abort', onAbort);
    child.stdout.on('data', (b: Buffer) => {
      stdout += b.toString('utf8');
    });
    child.stderr.on('data', (b: Buffer) => {
      stderr += b.toString('utf8');
    });
    child.on('error', (e) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      resolve({
        started: false,
        code: null,
        stdout: '',
        stderr: e.message,
      });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      resolve({ started, code, stdout, stderr });
    });
  });
}
