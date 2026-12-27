import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ModelTransport } from '@spockify/ide-client';
import { ToolRegistry, runHarness } from '../src/index';
import type { HarnessSession } from '../src/types';

test('failed tool diagnostics reach the next model turn with the original call identity', async () => {
  const registry = new ToolRegistry(); let turns = 0;
  const diagnostic = JSON.stringify({ schema: 'fail-object.v1', command: 'pytest -q', exit: 'exit 127', stdout_tail: 'pytest: command not found' });
  registry.register({ name: 'check_fixture', description: 'Check the fixture', mutates: false,
    parameters: { type: 'object', properties: {} } }, async () => ({ ok: false, error: 'tests_failed', content: diagnostic }));
  const requests: any[] = [];
  const transport = { async *streamChatCompletions(req: any) {
    requests.push(structuredClone(req));
    if (++turns === 1) yield { content: '', done: true, toolCalls: [{ id: 'failed-check', name: 'check_fixture', arguments: {} }] };
    else yield { content: 'The test dependency is unavailable.', done: true };
  } } as unknown as ModelTransport;
  const session: HarnessSession = { messages: [{ role: 'user', content: 'Check this supplied fixture.' }], tick: 0,
    readSet: [], toolLog: [], todos: [], cwd: process.cwd(), model: 'synthetic' };
  for await (const _event of runHarness({ transport, registry, session,
    policy: { mode: 'agent', yolo: true, maxTurns: 2, codingSpawn: false, repoRepairNudges: false }, continueOnProse: false })) { /* Drain the actual kernel. */ }
  const feedback = requests[1].messages.find((m: any) => m.role === 'tool');
  assert.equal(feedback.tool_call_id, 'failed-check');
  assert.equal(feedback.content, 'ERROR: tests_failed\n' + diagnostic);
  assert.equal(requests[1].messages.filter((m: any) => m.role === 'tool').length, 1);
});

test('native nested envelope is rejected before execution and corrected call keeps its own identity', async () => {
  const registry = new ToolRegistry(); let executions = 0, turns = 0;
  registry.register({ name: 'read_file', description: 'Read the requested local file', mutates: false,
    parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } }, async args => {
    executions++;
    return typeof args.path === 'string' ? { ok: true, content: 'supplied task' }
      : { ok: false, content: '', error: 'path outside frozen inputs' };
  });
  const requests: any[] = [];
  const transport = { async *streamChatCompletions(req: any) {
    requests.push(structuredClone(req)); turns++;
    if (turns === 1) yield { content: '', done: true, toolCalls: [{ id: 'nested', name: 'read_file', arguments: { name: 'read_file', arguments: { path: 'TASK.md' } } }] };
    else if (turns === 2) yield { content: '', done: true, toolCalls: [{ id: 'corrected', name: 'read_file', arguments: { path: 'TASK.md' } }] };
    else yield { content: 'Read the supplied task.', done: true };
  } } as unknown as ModelTransport;
  const session: HarnessSession = { messages: [{ role: 'user', content: 'Read TASK.md.' }], tick: 0,
    readSet: [], toolLog: [], todos: [], cwd: process.cwd(), model: 'synthetic' };
  const events: any[] = [];
  for await (const event of runHarness({ transport, registry, session,
    policy: { mode: 'agent', yolo: true, maxTurns: 3, codingSpawn: false, repoRepairNudges: false }, continueOnProse: false })) events.push(event);
  assert.equal(executions, 1);
  assert.deepEqual(events.filter(e => e.type === 'toolStart').map(e => e.id), ['corrected']);
  const rejected = events.find(e => e.type === 'toolResult' && e.id === 'nested');
  assert.equal(rejected.ok, false);
  assert.match(rejected.error, /Invalid tool arguments.*required.*path/);
  assert.ok(!rejected.error.includes('outside'));
  const feedback = requests[1].messages.find((m: any) => m.role === 'tool');
  assert.equal(feedback.tool_call_id, 'nested');
  assert.match(feedback.content, /required.*path/);
  const original = requests[1].messages.find((m: any) => m.tool_calls)?.tool_calls[0];
  assert.deepEqual(JSON.parse(original.function.arguments), { name: 'read_file', arguments: { path: 'TASK.md' } });
});

test('direct registry calls reject missing fields and non-object arguments before confirmation or mutation', async () => {
  const registry = new ToolRegistry(); let executions = 0, confirmations = 0;
  registry.register({ name: 'write_file', description: 'Write', mutates: true,
    parameters: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] } },
    async () => { executions++; return { ok: true, content: 'written' }; });
  const context = { mode: 'agent' as const, cwd: process.cwd(), yolo: false,
    confirm: async () => { confirmations++; return true; } };
  for (const args of [null, [], 'text', { name: 'write_file', arguments: { path: 'a', content: 'x' } }, { path: 4, content: 'private-value' }, { path: 'a' }]) {
    const result = await registry.call('write_file', args as any, context);
    assert.equal(result.ok, false); assert.match(result.error!, /Invalid tool arguments/);
    assert.ok(!result.error!.includes('private-value'));
  }
  assert.equal(executions, 0); assert.equal(confirmations, 0);
  assert.equal((await registry.call('write_file', { path: 'a', content: '' }, context)).ok, true);
  assert.equal(executions, 1); assert.equal(confirmations, 1);
});
