import { estimateMessageTokens } from '@spockify/harness';
/** Context-window HUD for CLI / pentest-eval. Not KV offload. */

export const DEFAULT_CONTEXT_WINDOW = 32_768;

/** Chars-per-token estimate used by the coding harness compact path. */
const CHARS_PER_TOKEN = 4;

/** A planning budget, never a claim about a model's actual serving configuration. */
export function contextWindowForModel(_model: string): number {
  const variable = 'SPOCKIFY_CONTEXT_WINDOW';
  const configured = process.env[variable];
  if (!configured) return DEFAULT_CONTEXT_WINDOW;
  const window = Number(configured);
  if (!Number.isSafeInteger(window) || window < 8192 || window > 16_777_216) {
    throw new Error(`${variable} must be an integer from 8192 to 16777216`);
  }
  return window;
}

export function estimateTokens(text: string): number {
  return Math.ceil((text || '').length / CHARS_PER_TOKEN);
}

type MeterMessage = { content?: string; name?: string; toolCalls?: unknown; tool_calls?: unknown;
  toolCallId?: string; tool_call_id?: string; role?: string };

export function estimateMessagesTokens(messages: MeterMessage[]): number {
  return estimateMessageTokens(messages);
}

function fmtK(n: number): string {
  const v = Math.max(0, Math.round(n));
  if (v < 10_000) return String(v);
  const k = v / 1000;
  const s = k >= 100 ? k.toFixed(0) : k.toFixed(1);
  return `${s.replace(/\.0$/, '')}k`;
}

export function formatContextLeft(opts: { used: number; window: number }): string {
  const window = Math.max(1, opts.window);
  const used = Math.max(0, opts.used);
  const left = Math.max(0, window - used);
  return `ctx ~${fmtK(used)}/${fmtK(window)} · ${fmtK(left)} left (planning estimate)`;
}

/** Short HUD fragment that survives a truncated status line. */
export function formatContextLeftShort(opts: { used: number; window: number }): string {
  const window = Math.max(1, opts.window);
  const left = Math.max(0, window - Math.max(0, opts.used));
  return `~${fmtK(left)} left`;
}

export function contextMeterFor(
  model: string,
  messages: MeterMessage[],
  extraTokens = 0,
): { used: number; window: number; left: number; label: string } {
  const window = contextWindowForModel(model);
  const used = estimateMessagesTokens(messages) + Math.max(0, extraTokens);
  const left = Math.max(0, window - used);
  return { used, window, left, label: formatContextLeft({ used, window }) };
}

/** Compact the thread this many tokens *before* the window (reply + tools). */
export const CONTEXT_RESERVE_TOKENS = 4096;

/** Harness counts the system prompt itself; do not subtract it twice. Unknown
 * endpoints retain the established 24k compaction policy. */
export function compactAtTokensFor(model: string, _extraTokens = 0): number {
  const window = contextWindowForModel(model);
  const budget = window - CONTEXT_RESERVE_TOKENS;
  const configured = process.env.SPOCKIFY_CONTEXT_WINDOW;
  return configured ? budget : Math.min(24_000, budget);
}
