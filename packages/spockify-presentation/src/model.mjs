import fs from 'node:fs';
import crypto from 'node:crypto';

const trim = value => String(value ?? '').replace(/\/+$/, '');

export class StudioModelClient {
  constructor({ baseUrl, apiKey, model, timeoutMs = 180000, maxAttempts = 3, transport = 'openai', think }) {
    if (!baseUrl || !model) throw new Error('Studio requires an explicit model endpoint and model id');
    if (!Number.isFinite(timeoutMs) || timeoutMs < 1 || timeoutMs > 900000) throw new Error('Studio model timeoutMs must be between 1 and 900000');
    if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 5) throw new Error('Studio model maxAttempts must be between 1 and 5');
    this.baseUrl = trim(baseUrl);
    this.apiKey = apiKey;
    this.model = model;
    this.timeoutMs = timeoutMs;
    this.maxAttempts = maxAttempts;
    this.transport = transport;
    this.think = think;
  }

  async complete(messages, { images = [], maxTokens = 10000, temperature = 0.25, onRetry, signal } = {}) {
    const started = Date.now();
    const isOllama = this.transport === 'ollama';
    const url = `${this.baseUrl}${isOllama ? '/api/chat' : '/v1/chat/completions'}`;
    const payload = isOllama
      ? { model: this.model, stream: false, format: 'json', ...(this.think === undefined ? {} : { think: this.think }), messages: messages.map((message, index) => ({
          role: message.role, content: message.content,
          ...(index === messages.length - 1 && images.length ? { images: images.map(file => fs.readFileSync(file).toString('base64')) } : {}),
        })), options: { temperature, num_predict: maxTokens } }
      : { model: this.model, stream: false, temperature, max_tokens: maxTokens,
          ...(typeof this.think === 'string' ? { think: this.think } : {}),
          messages: messages.map((message, index) => ({ role: message.role,
            content: index === messages.length - 1 && images.length
              ? [{ type: 'text', text: message.content }, ...images.map(file => ({ type: 'image_url', image_url: { url: `data:image/png;base64,${fs.readFileSync(file).toString('base64')}` } }))]
              : message.content,
          })) };
    for (let attempt = 1; attempt <= this.maxAttempts; attempt++) {
      const controller = new AbortController();
      let timedOut = false;
      const timer = setTimeout(() => { timedOut = true; controller.abort(); }, this.timeoutMs);
      const cancel = () => controller.abort();
      signal?.addEventListener('abort', cancel, { once: true });
      try {
      if (signal?.aborted) throw Object.assign(new Error('Studio model request cancelled'), { code: 'CANCELLED' });
      const response = await fetch(url, { method: 'POST', signal: controller.signal,
        headers: { 'content-type': 'application/json', ...(this.apiKey ? { authorization: `Bearer ${this.apiKey}` } : {}) },
        body: JSON.stringify(payload) });
      const body = await response.text();
      if (!response.ok) {
        const error = new Error(`Studio model ${this.model} returned HTTP ${response.status}: ${body.slice(0, 500)}`);
        error.status = response.status;
        throw error;
      }
      const parsed = JSON.parse(body);
      const content = isOllama ? parsed.message?.content : parsed.choices?.[0]?.message?.content;
      if (typeof content !== 'string' || !content.trim())
        throw Object.assign(new Error(`Studio model ${this.model} returned no answer text`), { code: 'EMPTY_RESPONSE' });
      return { content, receipt: { provider: isOllama ? 'ollama' : 'spockify-openai-compatible', model: this.model,
        endpoint: url, startedAt: new Date(started).toISOString(), durationMs: Date.now() - started,
        responseId: parsed.id ?? null, usage: parsed.usage ?? null, responseBytes: body.length, attempts: attempt } };
    } catch (error) {
      const cancelled = signal?.aborted || error?.code === 'CANCELLED';
      const category = cancelled ? 'cancelled' : timedOut ? 'request-timeout'
        : error?.status === 408 || error?.status === 504 ? 'upstream-timeout'
        : error?.status === 429 ? 'provider-queue'
        : [500, 502, 503].includes(error?.status) ? 'provider-unavailable'
        : error?.status ? 'provider-rejected'
        : error?.code === 'EMPTY_RESPONSE' ? 'empty-provider-response'
        : error instanceof TypeError || error?.name === 'AbortError' ? 'transport-failure' : 'invalid-response';
      const retryable = ['request-timeout', 'upstream-timeout', 'provider-queue', 'provider-unavailable', 'transport-failure', 'empty-provider-response'].includes(category);
      const reason = timedOut ? `Studio model ${this.model} timed out after ${this.timeoutMs} ms at ${url}` : error.message;
      if (!retryable || attempt === this.maxAttempts) {
        const terminal = new Error(`${reason} [${category}; attempt ${attempt}/${this.maxAttempts}]`);
        terminal.category = category;
        terminal.attempts = attempt;
        throw terminal;
      }
      const delayMs = Math.min(8000, 1000 * 2 ** (attempt - 1));
      onRetry?.({ category, attempt, maxAttempts: this.maxAttempts, delayMs, reason });
      await new Promise((resolve, reject) => {
        const cancelWait = () => { clearTimeout(wait); signal?.removeEventListener('abort', cancelWait); reject(Object.assign(new Error('Studio model request cancelled'), { category: 'cancelled' })); };
        const wait = setTimeout(() => { signal?.removeEventListener('abort', cancelWait); resolve(); }, delayMs);
        if (signal?.aborted) cancelWait();
        else signal?.addEventListener('abort', cancelWait, { once: true });
      });
    } finally { clearTimeout(timer); signal?.removeEventListener('abort', cancel); }
    }
  }
}

export class StudioImageClient {
  constructor({ baseUrl, apiKey, model, timeoutMs = 900000 }) {
    if (!baseUrl || !model) throw new Error('Studio image generation needs an endpoint and model id');
    this.baseUrl = trim(baseUrl); this.apiKey = apiKey; this.model = model; this.timeoutMs = timeoutMs;
  }

  async generate(prompt, outputFile, { size = '1024x1024', signal } = {}) {
    const started = Date.now();
    const url = `${this.baseUrl}/v1/images/generations`;
    const requestSignal = signal ? AbortSignal.any([signal, AbortSignal.timeout(this.timeoutMs)]) : AbortSignal.timeout(this.timeoutMs);
    const response = await fetch(url, { method: 'POST', signal: requestSignal,
      headers: { 'content-type': 'application/json', ...(this.apiKey ? { authorization: `Bearer ${this.apiKey}` } : {}) },
      body: JSON.stringify({ model: this.model, prompt, size, n: 1 }) });
    const body = await response.text();
    if (!response.ok) throw new Error(`Studio image model ${this.model} returned HTTP ${response.status}: ${body.slice(0, 400)}`);
    const parsed = JSON.parse(body);
    const b64 = parsed.data?.[0]?.b64_json;
    if (typeof b64 !== 'string') throw new Error('Studio image provider returned no b64_json image');
    const bytes = Buffer.from(b64, 'base64');
    if (bytes.length > 20_000_000 || bytes.length < 1000 || bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a' || bytes.toString('ascii', 12, 16) !== 'IHDR')
      throw new Error('Studio image provider returned an invalid PNG');
    fs.writeFileSync(outputFile, bytes);
    return { provider: 'spockify-image-api', model: this.model, endpoint: url, startedAt: new Date(started).toISOString(), durationMs: Date.now() - started,
      bytes: bytes.length, sha256: crypto.createHash('sha256').update(bytes).digest('hex'), requestedSize: size,
      actualSize: `${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}`, prompt, outputFile };
  }
}

export function parseModelJson(content) {
  const raw = content.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  // Models sometimes emit literal LaTeX escapes or omit only the final root
  // brace. Repair neither missing data nor unfinished strings/arrays.
  const escaped = raw.replace(/\\(?!["\\/bfnrtu])/g, '\\\\');
  const candidates = escaped === raw ? [raw] : [raw, escaped];
  for (const candidate of candidates) {
    try { return JSON.parse(candidate); } catch { /* try a bounded syntax repair */ }
    if (candidate.startsWith('{') && !candidate.endsWith(',')) {
      try { return JSON.parse(`${candidate}}`); } catch { /* validation will receive an error below */ }
    }
  }
  let message;
  try { JSON.parse(raw); } catch (error) { message = error.message; }
  throw new Error(`Studio model returned invalid JSON: ${message}; preview: ${raw.slice(0, 240)}`);
}
