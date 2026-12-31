import fs from 'node:fs';
import crypto from 'node:crypto';

const trim = value => String(value ?? '').replace(/\/+$/, '');

export class StudioModelClient {
  constructor({ baseUrl, apiKey, model, timeoutMs = 180000, transport = 'openai', think }) {
    if (!baseUrl || !model) throw new Error('Studio requires an explicit model endpoint and model id');
    this.baseUrl = trim(baseUrl);
    this.apiKey = apiKey;
    this.model = model;
    this.timeoutMs = timeoutMs;
    this.transport = transport;
    this.think = think;
  }

  async complete(messages, { images = [], maxTokens = 10000, temperature = 0.25 } = {}) {
    const started = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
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
    try {
      const response = await fetch(url, { method: 'POST', signal: controller.signal,
        headers: { 'content-type': 'application/json', ...(this.apiKey ? { authorization: `Bearer ${this.apiKey}` } : {}) },
        body: JSON.stringify(payload) });
      const body = await response.text();
      if (!response.ok) throw new Error(`Studio model ${this.model} returned HTTP ${response.status}: ${body.slice(0, 500)}`);
      const parsed = JSON.parse(body);
      const content = isOllama ? parsed.message?.content : parsed.choices?.[0]?.message?.content;
      if (typeof content !== 'string' || !content.trim()) throw new Error(`Studio model ${this.model} returned no answer text`);
      return { content, receipt: { provider: isOllama ? 'ollama' : 'spockify-openai-compatible', model: this.model,
        endpoint: url, startedAt: new Date(started).toISOString(), durationMs: Date.now() - started,
        responseId: parsed.id ?? null, usage: parsed.usage ?? null, responseBytes: body.length } };
    } catch (error) {
      if (error?.name === 'AbortError') throw new Error(`Studio model ${this.model} timed out after ${this.timeoutMs} ms at ${url}`);
      throw error;
    } finally { clearTimeout(timer); }
  }
}

export class StudioImageClient {
  constructor({ baseUrl, apiKey, model, timeoutMs = 900000 }) {
    if (!baseUrl || !model) throw new Error('Studio image generation needs an endpoint and model id');
    this.baseUrl = trim(baseUrl); this.apiKey = apiKey; this.model = model; this.timeoutMs = timeoutMs;
  }

  async generate(prompt, outputFile, { size = '1024x1024' } = {}) {
    const started = Date.now();
    const url = `${this.baseUrl}/v1/images/generations`;
    const response = await fetch(url, { method: 'POST', signal: AbortSignal.timeout(this.timeoutMs),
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
  try { return JSON.parse(raw); } catch (error) {
    // Models sometimes emit literal LaTeX escapes inside otherwise valid JSON.
    // Preserve the backslash as data so the planner can validate or reject the copy.
    const escaped = raw.replace(/\\(?!["\\/bfnrtu])/g, '\\\\');
    if (escaped !== raw) {
      try { return JSON.parse(escaped); } catch { /* report the original parse failure below */ }
    }
    throw new Error(`Studio model returned invalid JSON: ${error.message}; preview: ${raw.slice(0, 240)}`);
  }
}
