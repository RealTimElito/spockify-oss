import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createModelTransport, LlamaServerProvider, NEMOCHONK_CANDIDATE as C, type LlamaRuntimeBinding } from '../src/index';
import { parseStrictJson } from '../src/strictJson';

// Synthetic mocked transport only. These fixtures confer no native qualification.
function fixture(overrides: Partial<LlamaRuntimeBinding> = {}) {
  const binding: LlamaRuntimeBinding = { endpoint: 'http://127.0.0.1:8790', modelPath: '/fixture/' + C.artifact,
    artifactSha256: C.artifactSha256, runtimeRevision: C.runtimeRevision, runtimeClosureSha256: 'a'.repeat(64),
    qualifiedContextTokens: 16384, maxOutputTokens: 1536, reasoningEfforts: ['low', 'high'], structuredOutput: true,
    nativeTools: false, expiresAt: Date.now() + 60000, instanceId: 'synthetic-instance', evidenceReference: 'fixture-only', ...overrides };
  const calls: { url: string; init?: RequestInit }[] = [];
  let response: any = { model: C.alias, choices: [{ message: { role: 'assistant', content: '{"answer":"fixture"}', reasoning_content: 'synthetic private-channel sentinel' }, finish_reason: 'stop' }], usage: { prompt_tokens: 40, completion_tokens: 8 } };
  let props: any = { model_alias: C.alias, model_path: binding.modelPath, total_slots: 1, default_generation_settings: { n_ctx: 16384 } };
  const fetcher = async (input: any, init?: RequestInit) => {
    calls.push({ url: String(input), init });
    return new Response(JSON.stringify(String(input).endsWith('/props') ? props : String(input).endsWith('/v1/models') ? { data: [{ id: C.alias }] } : response), { status: 200 });
  };
  const options = { baseUrl: binding.endpoint, verifyRuntime: async () => ({ ...binding }), fetch: fetcher as typeof fetch };
  return { binding, calls, options, provider: new LlamaServerProvider(options), response: (r: any) => { response = r; }, props: (p: any) => { props = p; } };
}
const request = () => ({ model: C.id, messages: [{ role: 'user' as const, content: 'Synthetic supplied evidence only' }], response_format: { type: 'json_object' } });

test('factory uses explicit local provider; default remains unchanged', () => {
  const f = fixture();
  assert.ok(createModelTransport({ provider: 'local', llamaServer: f.options }) instanceof LlamaServerProvider);
  assert.equal(createModelTransport().providerId, 'remote');
});
test('missing host verifier fails before any network call', async () => {
  let calls = 0;
  const p = new LlamaServerProvider({ baseUrl: 'http://127.0.0.1:8790', fetch: async () => { calls++; throw Error(); } });
  await assert.rejects(p.chatCompletions(request()), /independent host qualification/); assert.equal(calls, 0);
});
test('loopback endpoint only; credentials, routes and remote hosts rejected', () => {
  for (const baseUrl of ['https://127.0.0.1:8790', 'http://example.invalid:8790', 'http://user:pass@127.0.0.1:8790', 'http://127.0.0.1:8790/other', 'http://127.0.0.1:8790/?x=1']) assert.throws(() => new LlamaServerProvider({ baseUrl }));
});
test('verified synthetic completion removes reasoning and preserves upstream effort', async () => {
  const f = fixture(); const result = await f.provider.chatCompletions({ ...request(), reasoning_effort: 'high' });
  assert.equal(result.choices[0].message?.content, '{"answer":"fixture"}');
  assert.equal(JSON.stringify(result).includes('sentinel'), false);
  const post = f.calls.find(x => x.init?.method === 'POST')!;
  const sent = JSON.parse(String(post.init?.body)); assert.equal(sent.model, C.alias); assert.equal(sent.reasoning_effort, 'high');
  assert.equal(sent.stream, false); assert.equal(sent.max_tokens, 1536); assert.equal(post.init?.redirect, 'error');
});
test('inventory exposes effective qualified context, not advertised maximum', async () => {
  const f = fixture(); const rows = await f.provider.listModels(); assert.equal(rows[0].id, C.id); assert.match(rows[0].name!, /16384/); assert.doesNotMatch(rows[0].name!, /1048576/);
});
test('artifact substitution and expired qualification reject before metadata requests', async () => {
  for (const overrides of [{ artifactSha256: 'b'.repeat(64) }, { expiresAt: 0 }, { runtimeRevision: 'other' }]) {
    const f = fixture(overrides); await assert.rejects(f.provider.chatCompletions(request()), /identity\/configuration/); assert.equal(f.calls.length, 0);
  }
});
test('effective context mismatch fails without inference', async () => {
  const f = fixture(); f.props({ model_alias: C.alias, model_path: f.binding.modelPath, total_slots: 1, default_generation_settings: { n_ctx: 8192 } });
  await assert.rejects(f.provider.chatCompletions(request()), /effective context/); assert.equal(f.calls.some(x => x.init?.method === 'POST'), false);
});
test('Auto, quant substitutions and unsupported effort fail closed', async () => {
  for (const patch of [{ model: 'spockify-auto' }, { model: C.id + '-q2' }, { reasoning_effort: 'medium' }, { reasoning_effort: 'off' }]) {
    const f = fixture(); await assert.rejects(f.provider.chatCompletions({ ...request(), ...patch })); assert.equal(f.calls.some(x => x.init?.method === 'POST'), false);
  }
});
test('native tools and FIM remain unavailable', async () => {
  const f = fixture(); assert.equal(f.provider.nativeToolCalls, false);
  await assert.rejects(f.provider.chatCompletions({ ...request(), tools: [{ type: 'function' }] }), /native tools/);
  await assert.rejects(f.provider.ghostSuggest({ code: 'fixture' }), /FIM/);
});
test('truncated, substituted, private-channel and over-budget completions rejected', async () => {
  for (const response of [
    { model: C.alias, choices: [{ message: { role: 'assistant', content: '{}' }, finish_reason: 'length' }] },
    { model: 'substitute', choices: [{ message: { role: 'assistant', content: '{}' }, finish_reason: 'stop' }] },
    { model: C.alias, choices: [{ message: { role: 'assistant', content: '<think>fixture</think>{}' }, finish_reason: 'stop' }] },
    { model: C.alias, choices: [{ message: { role: 'assistant', content: '{}' }, finish_reason: 'stop' }], usage: { prompt_tokens: 16380, completion_tokens: 8 } },
  ]) { const f = fixture(); f.response(response); await assert.rejects(f.provider.chatCompletions(request())); }
});
test('structured output rejects duplicate members and non-finite numeric literals', async () => {
  for (const content of ['{"x":1,"x":2}', '{"x":1e999}', '[1,2]', '{} trailing']) {
    const f = fixture(); f.response({ model: C.alias, choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 10 } });
    await assert.rejects(f.provider.chatCompletions(request()), /structured response/);
  }
});
test('runtime instance changes during request invalidate result', async () => {
  const f = fixture(); let verifies = 0;
  const p = new LlamaServerProvider({ ...f.options, verifyRuntime: async () => ({ ...f.binding, instanceId: String(++verifies) }) });
  await assert.rejects(p.chatCompletions(request()), /binding changed/);
});
test('caller cancellation before request performs no network or verifier work', async () => {
  const f = fixture(); const ctrl = new AbortController(); ctrl.abort(); let calls = 0;
  const p = new LlamaServerProvider({ ...f.options, verifyRuntime: async () => { calls++; return f.binding; } });
  await assert.rejects(async () => { for await (const _ of p.streamChatCompletions(request(), ctrl.signal)) { /* none */ } }, /cancelled/);
  assert.equal(calls, 0); assert.equal(f.calls.length, 0);
});
test('deadline bounds a stalled qualification hook and aborts its signal', async () => {
  let seen: AbortSignal | undefined; const f = fixture();
  const p = new LlamaServerProvider({ ...f.options, timeoutMs: 10, verifyRuntime: s => { seen = s; return new Promise(() => {}); } });
  await assert.rejects(p.chatCompletions(request()), /deadline/); assert.equal(seen?.aborted, true);
});
test('cancellation interrupts response body and returns no partial completion', async () => {
  const f = fixture(); let cancelled = false; const ctrl = new AbortController();
  const p = new LlamaServerProvider({ ...f.options, fetch: async (url, init) => {
    if (init?.method !== 'POST') return f.options.fetch(url, init);
    setTimeout(() => ctrl.abort(), 5);
    return new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('{"choices":')); }, cancel() { cancelled = true; } }));
  } });
  await assert.rejects(async () => { for await (const _ of p.streamChatCompletions(request(), ctrl.signal)) { assert.fail('must not emit partial'); } });
  assert.equal(cancelled, true);
});
test('strict JSON parser rejects ambiguous and deeply nested envelopes', () => {
  for (const value of ['{"a":1,"\\u0061":2}', '1e999', 'NaN', '[1,]', '{"a":1,}', '\u00a0{}', '['.repeat(65) + '0' + ']'.repeat(65)]) assert.throws(() => parseStrictJson(value));
  assert.equal(parseStrictJson('{"__proto__":{"safe":true}}').__proto__.safe, true);
});

test('existing remote IDE/client route rejects candidate before sending evidence', async () => {
  let calls = 0;
  const p = createModelTransport({ baseUrl: 'http://127.0.0.1:3080', fetch: async () => { calls++; throw Error('unexpected network'); } });
  await assert.rejects(p.chatCompletions(request()), /remote\/Ollama fallback/);
  await assert.rejects(async () => { for await (const _ of p.streamChatCompletions(request())) { assert.fail(); } }, /remote\/Ollama fallback/);
  assert.equal(calls, 0);
});


test('expiry during metadata verification rejects before inference', async t => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const f = fixture({ expiresAt: now + 10 });
  const p = new LlamaServerProvider({ ...f.options, fetch: async (url, init) => {
    if (String(url).endsWith('/props')) now += 20;
    return f.options.fetch(url, init);
  } });
  await assert.rejects(p.chatCompletions(request()), /expired during metadata/);
  assert.equal(f.calls.filter(x => x.init?.method === 'GET').length, 2);
  assert.equal(f.calls.some(x => x.init?.method === 'POST'), false);
});
test('reused mutable host receipt cannot hide instance replacement', async () => {
  const f = fixture(); let verifies = 0;
  const p = new LlamaServerProvider({ ...f.options, verifyRuntime: async () => {
    f.binding.instanceId = String(++verifies); return f.binding;
  } });
  await assert.rejects(p.chatCompletions(request()), /binding changed/);
});
test('empty completed responses are not successful replies', async () => {
  const f = fixture(); f.response({ model: C.alias, choices: [{ message: { role: 'assistant', content: '  ' }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 0 } });
  await assert.rejects(f.provider.chatCompletions({ model: C.id, messages: request().messages }), /incomplete/);
});
