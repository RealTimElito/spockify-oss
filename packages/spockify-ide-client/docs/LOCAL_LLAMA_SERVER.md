# Explicit local llama-server candidate

The existing `ModelTransport` factory now supports a local llama-server backend for the exact NemoChonk Nano 95B-A7B MXFP4 candidate. This is source-level integration with mocked acceptance tests, **not native model qualification or a default-model change**. Ordinary remote/Ollama behavior and Auto remain unchanged. No model weights, private AOF source, credentials, protected resource installer or host-specific receipt are included.

## Product integration

The candidate is `nemochonk-nano-95b-a7b-mxfp4` in the shared catalog, `promoted:false`, with a `qualification required` label. The CLI recognizes the candidate and fails before probing Ollama or production routes unless its caller supplies an explicit qualified local configuration. IDE integrations can use the same exported transport. There is no new IDE credential/host setting or automatically installed route in this increment.

```ts
import { createModelTransport, NEMOCHONK_CANDIDATE } from '@spockify/ide-client';

const transport = createModelTransport({
  provider: 'local',
  llamaServer: {
    baseUrl: 'http://127.0.0.1:8790',
    // Supplied by the host integration after independent native qualification.
    // It must revalidate the real artifact, runtime closure, process identity,
    // GPU residency and existing resource/execution authority on each invocation.
    verifyRuntime: verifyQualifiedHostBinding,
  },
});
const result = await transport.chatCompletions({
  model: NEMOCHONK_CANDIDATE.id,
  messages: [{ role: 'user', content: 'Summarize this supplied synthetic record: ...' }],
  reasoning_effort: 'low',
  max_tokens: 512,
});
```

`verifyQualifiedHostBinding` is intentionally **not** an included success stub. `LlamaRuntimeBinding` is a typed integration boundary, not a way to self-grant authority. The deployment adapter must validate independent qualification evidence and return the exact endpoint, model path, artifact digest, runtime revision and linked-library digest, qualified context and output cap, qualified reasoning efforts, structured-output capability, live instance identity, evidence reference and finite expiry. Returning an unchecked configuration object would violate the adapter contract. Missing/expired/inconsistent binding makes the provider unavailable.

This increment does not wire a real primary-host verifier into CLI/IDE deployment. That step depends on the root-owned host qualification workstream. Consequently, no command here claims that NemoChonk can already be selected for live use. Client-library construction, catalog recognition, fail-closed CLI dispatch and the existing harness protocol are implemented and independently testable offline.

## Runtime contract and boundaries

The client checks `/v1/models` and `/props` before and after each request. Require exactly one server model, alias `nemochonk-mxfp4-candidate`, matching artifact path, one slot and effective slot context equal to the independently qualified context. Standard llama-server metadata does **not** prove an artifact digest or GPU residency; that evidence must come from the host verifier. The API shape was checked against the pinned upstream server source. Actual native compatibility remains a separate gate.

Only an explicitly supplied HTTP loopback endpoint is accepted; authorized SSH forwarding may supply it. No DNS host, public endpoint, credential-bearing URL, redirect, provider substitution, download or model-load command is used. There is no scheduler or protected-policy modification in the client. A binding is admission evidence, not a new resource manager.

Requests and responses are bounded. One absolute client deadline (at most 60 seconds) covers verification, metadata, transport and response validation; caller cancellation reaches the same abort controller. There are no retries. The streaming interface buffers the final response until identity, accounting and completion checks pass, so it does not yet provide token-by-token output or TTFT metrics. A network abort is not proof of GPU cancellation: the independent native gate must establish server cancellation/recovery and the existing host controls must own process cleanup.

Reasoning effort uses upstream `low`, `high`, `max`, limited to the independently qualified set. Unsupported `off`/`medium` requests fail rather than being silently remapped. Native tool calls and FIM/Tab are unavailable. The shared harness uses its **existing** tool-fence parser/executor and text tool-result history when `nativeToolCalls=false`; no alternative tool runtime or permission path is introduced. Tool permissions and deterministic result validation remain with the harness.

Responses must finish normally (`stop`), identify the exact alias and stay within reported prompt/output/context bounds. Truncation, unsupported action transport, private-channel markup mixed into final text, duplicate JSON members, non-finite numeric literals and malformed JSON fail closed. Dedicated upstream reasoning fields are discarded. For structured output, the client validates strict JSON-object syntax; application-specific schema and evidence verification remain independent caller responsibilities.

## Immutable provenance and licensing

- Source: `mistralai/NemoChonk-Nano-95B-A7B-Preview`, revision `8b1fcd46eae2d962c3ccdab0d1dc929990ac2a07`.
- GGUF: `ggml-org/NemoChonk-Nano-95B-A7B-Preview-GGUF`, revision `f3fb9c7ea5b4f026692ac12c81666e7692a6ed2b`.
- File: `NemoChonk-Nano-95B-A7B-Preview-MXFP4.gguf`, 53,382,640,032 bytes.
- SHA-256: `ddd9c24d20d8d7b0d7c0a0f20a57f547eb09296ad45817645e0c3a2baa1d6347`.
- Maintained llama.cpp revision: `6a72ead8115d17ffe8d37bd32d49cd1135548f96`.
- [Full upstream model license](NEMOCHONK_MODEL_LICENSE.md), retained unchanged. Its own terms govern model use; the client package's MIT license does not relicense model weights.

The Mistral 5 Ecosystem Open-Weight License has separate commercial conditions for Model-as-a-Service businesses and the specified revenue threshold. Its temporary internal evaluation exception does not establish customer-demo or redistribution eligibility. Ownership/business review remains required for those uses. No redistribution of model weights is authorized or performed by this source change.

Source and test closure for public review: the IDE-client provider/parser/factory/interface changes and this documentation/license; the shared harness catalog and text-tool compatibility change; CLI candidate dispatch; corresponding harmless mocked tests. No private directory, historical operational evidence, hostname, machine identity, root permit, operating mandate or protected unit is a runtime dependency.

## Reproduction

Build the existing local dependency chain (`ide-client`, `mcp`, `harness`, `harness-host`, `cli`). Run the IDE-client tests, harness catalog/tool-choice/local-llama-fence tests, and CLI labModelPin tests. All added network behavior uses injected mocked `fetch`; no test contacts any Spark or model endpoint. A passing fixture is not native GPU/inference evidence.
