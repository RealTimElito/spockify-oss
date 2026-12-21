/** Explicit local llama-server transport. Never installs, loads or promotes a model. */
import { parseStrictJson } from './strictJson';
import type { ModelTransport, ChatStreamChunk } from './transport';
import type { ChatCompletionsRequest, ChatCompletionsResponse, GhostSuggestRequest, GhostSuggestResponse, ModelInfo } from './types';

export const NEMOCHONK_CANDIDATE = Object.freeze({
  id: 'nemochonk-nano-95b-a7b-mxfp4',
  alias: 'nemochonk-mxfp4-candidate',
  artifact: 'NemoChonk-Nano-95B-A7B-Preview-MXFP4.gguf',
  artifactSha256: 'ddd9c24d20d8d7b0d7c0a0f20a57f547eb09296ad45817645e0c3a2baa1d6347',
  artifactBytes: 53382640032,
  upstreamRevision: '8b1fcd46eae2d962c3ccdab0d1dc929990ac2a07',
  ggufRevision: 'f3fb9c7ea5b4f026692ac12c81666e7692a6ed2b',
  runtimeRevision: '6a72ead8115d17ffe8d37bd32d49cd1135548f96',
  promoted: false,
});
export type LlamaReasoningEffort = 'low' | 'high' | 'max';
/** Issued by the host's independent qualification/admission integration, not /props. */
export interface LlamaRuntimeBinding {
  endpoint: string;
  modelPath: string;
  artifactSha256: string;
  runtimeRevision: string;
  runtimeClosureSha256: string;
  qualifiedContextTokens: number;
  maxOutputTokens: number;
  reasoningEfforts: LlamaReasoningEffort[];
  structuredOutput: boolean;
  nativeTools: false;
  expiresAt: number;
  /** Stable live process/resource identity; changed identity rejects an in-flight result. */
  instanceId: string;
  evidenceReference: string;
}
export interface LlamaServerOptions {
  baseUrl: string;
  /** Required at use time. Must independently validate artifact/runtime/residency/authority. */
  verifyRuntime?: (signal: AbortSignal) => Promise<LlamaRuntimeBinding>;
  fetch?: typeof globalThis.fetch;
  timeoutMs?: number;
}
export class LocalModelUnavailable extends Error {
  constructor(message: string) { super(message); this.name = 'LocalModelUnavailable'; }
}
function endpoint(raw: string): string {
  const u = new URL(raw);
  if (u.protocol !== 'http:' || !['127.0.0.1', '[::1]'].includes(u.hostname) || u.username || u.password || u.search || u.hash || !['', '/', '/v1', '/v1/'].includes(u.pathname)) {
    throw new LocalModelUnavailable('llama-server requires an explicit HTTP loopback endpoint (an authorized tunnel is also possible)');
  }
  return u.origin;
}
function integer(n: unknown, min: number, max: number): n is number {
  return Number.isSafeInteger(n) && Number(n) >= min && Number(n) <= max;
}
const hex = /^[a-f0-9]{64}$/;
/** No raw HTTP body, prompt or reasoning is included in diagnostic messages. */
export class LlamaServerProvider implements ModelTransport {
  readonly providerId = 'local' as const;
  readonly nativeToolCalls = false;
  private readonly base: string;
  private readonly fetcher: typeof globalThis.fetch;
  private readonly timeout: number;
  constructor(private readonly options: LlamaServerOptions) {
    this.base = endpoint(options.baseUrl);
    this.fetcher = options.fetch ?? globalThis.fetch.bind(globalThis);
    this.timeout = options.timeoutMs ?? 60000;
    if (!integer(this.timeout, 1, 60000)) throw new LocalModelUnavailable('deadline must be between 1 and 60000 ms');
  }
  private async bounded<T>(signal: AbortSignal | undefined, fn: (s: AbortSignal) => Promise<T>): Promise<T> {
    const ctrl = new AbortController();
    const abort = () => ctrl.abort();
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
    const timer = setTimeout(abort, this.timeout);
    let rejectAbort: (() => void) | undefined;
    const cancelled = new Promise<never>((_, reject) => {
      rejectAbort = () => reject(new LocalModelUnavailable('local model request cancelled or deadline exceeded'));
      ctrl.signal.addEventListener('abort', rejectAbort, { once: true });
      if (ctrl.signal.aborted) rejectAbort();
    });
    try { return await Promise.race([Promise.resolve().then(() => { if (ctrl.signal.aborted) throw new LocalModelUnavailable('local request cancelled'); return fn(ctrl.signal); }), cancelled]); }
    finally {
      clearTimeout(timer); signal?.removeEventListener('abort', abort);
      if (rejectAbort) ctrl.signal.removeEventListener('abort', rejectAbort);
      ctrl.abort();
    }
  }
  private async json(path: string, signal: AbortSignal, body?: unknown): Promise<any> {
    if (signal.aborted) throw new LocalModelUnavailable('local request cancelled');
    let res: Response;
    try {
      res = await this.fetcher(this.base + path, { method: body === undefined ? 'GET' : 'POST', redirect: 'error', signal,
        headers: { 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    } catch { throw new LocalModelUnavailable('local llama-server transport unavailable'); }
    if (!res.ok || !res.body) throw new LocalModelUnavailable(`local llama-server HTTP failure (${res.status})`);
    const reader = res.body.getReader();
    const cancelReader = () => { void reader.cancel().catch(() => undefined); };
    signal.addEventListener('abort', cancelReader, { once: true });
    const pieces: Uint8Array[] = []; let size = 0;
    try {
      while (true) {
        if (signal.aborted) throw new LocalModelUnavailable('local request cancelled');
        const part = await reader.read(); if (part.done) break;
        size += part.value.byteLength;
        if (size > 1048576) throw new LocalModelUnavailable('local response exceeds byte bound');
        pieces.push(part.value);
      }
      const joined = new Uint8Array(size); let offset = 0;
      for (const piece of pieces) { joined.set(piece, offset); offset += piece.length; }
      try { return parseStrictJson(new TextDecoder('utf-8', { fatal: true }).decode(joined)); }
      catch { throw new LocalModelUnavailable('local response is not valid JSON'); }
    } finally { signal.removeEventListener('abort', cancelReader); await reader.cancel().catch(() => undefined); reader.releaseLock(); }
  }
  private async binding(signal: AbortSignal): Promise<LlamaRuntimeBinding> {
    if (!this.options.verifyRuntime) throw new LocalModelUnavailable('candidate unavailable: independent host qualification/admission binding is required');
    let b: LlamaRuntimeBinding;
    try { b = structuredClone(await this.options.verifyRuntime(signal)); }
    catch { throw new LocalModelUnavailable('independent host qualification/admission is unavailable'); }
    if (signal.aborted) throw new LocalModelUnavailable('local request cancelled');
    if (!b || typeof b !== 'object' || typeof b.endpoint !== 'string' || typeof b.modelPath !== 'string') throw new LocalModelUnavailable('candidate qualification binding is malformed');
    if (endpoint(b.endpoint) !== this.base || b.artifactSha256 !== NEMOCHONK_CANDIDATE.artifactSha256 || b.runtimeRevision !== NEMOCHONK_CANDIDATE.runtimeRevision ||
      !hex.test(b.runtimeClosureSha256) || !b.modelPath.endsWith('/' + NEMOCHONK_CANDIDATE.artifact) ||
      !integer(b.qualifiedContextTokens, 1, 1048576) || !integer(b.maxOutputTokens, 1, b.qualifiedContextTokens) ||
      !Number.isFinite(b.expiresAt) || b.expiresAt <= Date.now() || !b.instanceId || !b.evidenceReference ||
      b.nativeTools !== false || typeof b.structuredOutput !== 'boolean' || !Array.isArray(b.reasoningEfforts) || !b.reasoningEfforts.length || b.reasoningEfforts.some(x => !['low', 'high', 'max'].includes(x))) {
      throw new LocalModelUnavailable('candidate qualification identity/configuration is invalid or expired');
    }
    const [models, props] = await Promise.all([this.json('/v1/models', signal), this.json('/props', signal)]);
    if (!models || !props || !Array.isArray(models.data) || models.data.length !== 1 || models.data[0]?.id !== NEMOCHONK_CANDIDATE.alias ||
      props.model_alias !== NEMOCHONK_CANDIDATE.alias || props.model_path !== b.modelPath ||
      props.total_slots !== 1 || props.default_generation_settings?.n_ctx !== b.qualifiedContextTokens) {
      throw new LocalModelUnavailable('actual llama-server model or effective context differs from qualified binding');
    }
    if (b.expiresAt <= Date.now()) throw new LocalModelUnavailable('candidate qualification expired during metadata verification');
    return b;
  }
  async health() {
    try { await this.bounded(undefined, s => this.binding(s)); return { ok: true, baseUrl: this.base }; }
    catch { return { ok: false, baseUrl: this.base, detail: 'local candidate unavailable or unqualified' }; }
  }
  async listModels(): Promise<ModelInfo[]> {
    return this.bounded(undefined, async s => {
      const b = await this.binding(s);
      return [{ id: NEMOCHONK_CANDIDATE.id, name: `NemoChonk MXFP4 · qualified context ${b.qualifiedContextTokens} · explicit candidate`, owned_by: 'local-llama-server' }];
    });
  }
  private async complete(request: ChatCompletionsRequest, signal?: AbortSignal): Promise<ChatCompletionsResponse> {
    return this.bounded(signal, async s => {
      const allowed = new Set(['model', 'messages', 'stream', 'temperature', 'max_tokens', 'reasoning_effort', 'spockify_thinking', 'response_format', 'tools', 'tool_choice']);
      if (Object.keys(request).some(k => request[k] !== undefined && !allowed.has(k))) throw new LocalModelUnavailable('unsupported request setting; no silent configuration changes');
      if (request.temperature !== undefined && (!Number.isFinite(request.temperature) || request.temperature < 0 || request.temperature > 2)) throw new LocalModelUnavailable('invalid temperature');
      const b = await this.binding(s);
      if (request.model !== NEMOCHONK_CANDIDATE.id && request.model !== NEMOCHONK_CANDIDATE.alias) throw new LocalModelUnavailable('explicit candidate selection required; no Auto or substitution');
      if (!Array.isArray(request.messages) || !request.messages.length || request.messages.length > 256 ||
        request.messages.some(m => !['system', 'user', 'assistant', 'tool'].includes(m.role) || typeof m.content !== 'string') ||
        new TextEncoder().encode(JSON.stringify(request.messages)).length > 262144) throw new LocalModelUnavailable('unsupported messages or input byte bound exceeded');
      const max = request.max_tokens ?? Math.min(1536, b.maxOutputTokens);
      if (!integer(max, 1, b.maxOutputTokens)) throw new LocalModelUnavailable('generated-token cap exceeds qualified profile');
      const effort = request.reasoning_effort ?? request.spockify_thinking ?? 'low';
      if (!b.reasoningEfforts.includes(effort as LlamaReasoningEffort)) throw new LocalModelUnavailable('reasoning effort is not qualified (no silent remapping)');
      const format = request.response_format as { type?: string } | undefined;
      if (format && !['json_object', 'json_schema'].includes(format.type || '')) throw new LocalModelUnavailable('unsupported structured response format');
      if (request.response_format && !b.structuredOutput) throw new LocalModelUnavailable('structured responses are not qualified');
      if ((request.tools || request.tool_choice || request.messages.some(m => m.tool_calls || m.role === 'tool'))) throw new LocalModelUnavailable('native tools are not qualified; use the existing harness tool-fence mode');
      const body: Record<string, unknown> = { model: NEMOCHONK_CANDIDATE.alias, messages: request.messages, stream: false, max_tokens: max, reasoning_effort: effort, temperature: request.temperature ?? 0 };
      for (const k of ['response_format', 'tools', 'tool_choice']) if (request[k] !== undefined) body[k] = request[k];
      if (new TextEncoder().encode(JSON.stringify(body)).length > 262144) throw new LocalModelUnavailable('serialized request exceeds byte bound');
      if (b.expiresAt <= Date.now()) throw new LocalModelUnavailable('candidate qualification expired before inference');
      const result = await this.json('/v1/chat/completions', s, body);
      const c = result.choices?.[0]; const message = c?.message;
      if (result.model !== NEMOCHONK_CANDIDATE.alias || result.choices?.length !== 1 || c?.finish_reason !== 'stop' || message?.role !== 'assistant' ||
        typeof message.content !== 'string' || !message.content.trim() || /<(?:think|analysis)\b|\[\/?THINK\]/i.test(message.content) || message.tool_calls || message.function_call) {
        throw new LocalModelUnavailable('incomplete, substituted or unsupported local completion');
      }
      const usage = result.usage;
      if (!integer(usage?.prompt_tokens, 0, b.qualifiedContextTokens) || !integer(usage?.completion_tokens, 0, max) || usage.prompt_tokens + usage.completion_tokens > b.qualifiedContextTokens) throw new LocalModelUnavailable('local completion exceeded qualified accounting bounds');
      if (request.response_format) {
        try { const parsed = parseStrictJson(message.content); if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(); }
        catch { throw new LocalModelUnavailable('structured response is not a JSON object'); }
      }
      const after = await this.binding(s);
      if (JSON.stringify(after) !== JSON.stringify(b)) throw new LocalModelUnavailable('runtime binding changed during request');
      // Dedicated reasoning fields and arbitrary upstream properties never escape.
      return { model: NEMOCHONK_CANDIDATE.id, choices: [{ index: 0, message: { role: 'assistant', content: message.content }, finish_reason: 'stop' }], usage: { prompt_tokens: usage.prompt_tokens, completion_tokens: usage.completion_tokens } };
    });
  }
  chatCompletions(request: ChatCompletionsRequest) { return this.complete(request); }
  async *streamChatCompletions(request: ChatCompletionsRequest, signal?: AbortSignal): AsyncIterable<ChatStreamChunk> {
    // Buffer until final identity/accounting validation. No unverified partial output.
    const result = await this.complete(request, signal);
    yield { content: result.choices[0].message!.content as string, model: NEMOCHONK_CANDIDATE.id, done: true, finishReason: 'stop', usage: result.usage };
  }
  async ghostSuggest(_request: GhostSuggestRequest): Promise<GhostSuggestResponse> {
    throw new LocalModelUnavailable('this chat candidate has no qualified FIM/Tab capability');
  }
}
