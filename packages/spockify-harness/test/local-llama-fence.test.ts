import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ToolRegistry, runHarness } from '../src/index';
import type { HarnessSession } from '../src/types';
import type { ModelTransport } from '@spockify/ide-client';

test('text-only local provider uses existing tool-fence executor and text result history', async () => {
  const requests: any[] = []; let executed = 0;
  const transport = {
    nativeToolCalls: false,
    async *streamChatCompletions(request: any) {
      requests.push(request);
      if (requests.length === 1) yield { content: '```tool\n{"name":"read_fixture","arguments":{}}\n```', done: true };
      else yield { content: 'The supplied fixture says hello.', done: true };
    },
  } as unknown as ModelTransport;
  const registry = new ToolRegistry();
  registry.register({ name: 'read_fixture', description: 'Read supplied synthetic fixture', mutates: false, parameters: { type: 'object', properties: {} } }, async () => { executed++; return { ok: true, content: 'hello fixture' }; });
  const session: HarnessSession = { messages: [{ role: 'user', content: 'Read the supplied fixture.' }], tick: 0, readSet: [], toolLog: [], todos: [], cwd: process.cwd(), model: 'nemochonk-nano-95b-a7b-mxfp4' };
  for await (const _ of runHarness({ transport, session, registry, policy: { mode: 'agent', yolo: true, maxTurns: 2, codingSpawn: false, repoRepairNudges: false }, continueOnProse: false })) { /* drain */ }
  assert.equal(executed, 1); assert.equal(requests.length, 2);
  for (const request of requests) { assert.equal(request.tools, undefined); assert.equal(request.tool_choice, undefined); assert.ok(request.messages.every((m: any) => m.role !== 'tool' && !m.tool_calls)); }
  assert.ok(requests[1].messages.some((m: any) => m.role === 'user' && m.content.includes('hello fixture')));
});
