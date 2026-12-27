import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ToolRegistry, registerHarnessTools, runAgentTurn } from '../src/index';
import { specsFromTaskCalls } from '../src/codingSpawn';

test('mixed native task round validates before spawning and preserves one assistant record and every result ID', async () => {
  const registry = new ToolRegistry(); registerHarnessTools(registry);
  let reads = 0, parentTurns = 0, childRequests = 0;
  const confirmations: string[] = [], events: any[] = [], requests: any[] = [];
  registry.register({ name: 'read_file', description: 'Synthetic fixture read', mutates: false,
    parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } },
    async () => { reads++; return { ok: true, content: 'fixture' }; });
  const task = (id: string, args: unknown) => ({ id, name: 'task', argumentsRaw: JSON.stringify(args) });
  const calls = [task('null-task', null), task('number-task', { kind: 'explore', prompt: 12345 }),
    task('nested-task', { name: 'task', arguments: { kind: 'explore', prompt: 'CHILD_VALID' } }),
    task('valid-task', { kind: 'explore', prompt: 'CHILD_VALID inspect supplied fixture' }),
    task('capped-task', { kind: 'explore', prompt: 'CHILD_EXTRA inspect supplied fixture' }),
    { id: 'read', name: 'read_file', arguments: { path: 'fixture' } }];
  const transport: any = { async *streamChatCompletions(req: any) {
    if (req.messages.some((m: any) => m.role === 'user' && /^CHILD_/.test(m.content))) {
      childRequests++; yield { content: 'Fixture inspected. done', done: true }; return;
    }
    requests.push(structuredClone(req)); parentTurns++;
    yield parentTurns === 1 ? { content: '', toolCalls: calls, done: true } : { content: 'Done.', done: true };
  } };
  const priorCap = process.env.SPOCKIFY_CODING_SPAWN_MAX;
  process.env.SPOCKIFY_CODING_SPAWN_MAX = '1';
  try {
    await runAgentTurn({ registry, transport, model: 'synthetic', cwd: process.cwd(), mode: 'agent',
      messages: [{ role: 'user', content: 'Inspect the supplied fixture.' }], maxTurns: 2,
      continueOnProse: false, yolo: false, confirm: async (name) => { confirmations.push(name); return true; },
      onEvent: e => events.push(e) });
  } finally {
    if (priorCap === undefined) delete process.env.SPOCKIFY_CODING_SPAWN_MAX;
    else process.env.SPOCKIFY_CODING_SPAWN_MAX = priorCap;
  }
  assert.equal(childRequests, 1); assert.equal(reads, 1);
  assert.deepEqual(confirmations, ['task']);
  const results = events.filter(e => e.type === 'toolResult');
  assert.equal(results.length, 6);
  for (const id of ['null-task', 'number-task', 'nested-task', 'capped-task']) {
    assert.equal(results.find(e => e.id === id)?.ok, false, id);
    assert.equal(events.some(e => e.type === 'toolStart' && e.id === id), false, id);
  }
  assert.equal(results.find(e => e.id === 'valid-task')?.ok, true);
  const history = requests[1].messages;
  const assistants = history.filter((m: any) => m.tool_calls?.length);
  assert.equal(assistants.length, 1);
  assert.equal(assistants[0].tool_calls.length, 6);
  assert.equal(JSON.parse(assistants[0].tool_calls[0].function.arguments), null);
  const ids = history.filter((m: any) => m.role === 'tool').map((m: any) => m.tool_call_id);
  assert.deepEqual(ids.sort(), calls.map(c => c.id).sort());
});

test('task denial and replay never spawn, and invalid parser values are not coerced', async () => {
  assert.deepEqual(specsFromTaskCalls([{ id: 'n', name: 'task', arguments: null as any }]), []);
  assert.deepEqual(specsFromTaskCalls([{ id: 'n', name: 'task', arguments: { kind: 'explore', prompt: 12345 } }]), []);
  const registry = new ToolRegistry(); registerHarnessTools(registry);
  let turns = 0, confirmations = 0; const events: any[] = [];
  const transport: any = { async *streamChatCompletions() {
    turns++; yield turns <= 2 ? { content: '', done: true,
      toolCalls: [{ id: 'denied', name: 'task', arguments: { kind: 'explore', prompt: 'Inspect fixture' } }] }
      : { content: 'Done.', done: true };
  } };
  await runAgentTurn({ registry, transport, model: 'synthetic', cwd: process.cwd(), mode: 'agent',
    messages: [{ role: 'user', content: 'Inspect fixture.' }], maxTurns: 3, continueOnProse: false,
    confirm: async () => { confirmations++; return false; }, onEvent: e => events.push(e) });
  assert.equal(confirmations, 1);
  assert.equal(events.some(e => e.type === 'taskSpawn' || e.type === 'toolStart'), false);
  const results = events.filter(e => e.type === 'toolResult');
  assert.equal(results.length, 2); assert.equal(results[0].error, 'User denied tool');
  assert.match(results[1].error, /replay|duplicate|reused/i);
});


test('child recovers from null arguments and its done digest retains the recovery and linked error', async () => {
  const registry = new ToolRegistry(); registerHarnessTools(registry);
  let parentTurns = 0, childTurns = 0;
  const childRequests: any[] = [], events: any[] = [];
  const transport: any = { async *streamChatCompletions(req: any) {
    if (req.messages.some((m: any) => m.role === 'user' && /^CHILD_NULL/.test(m.content))) {
      childRequests.push(structuredClone(req)); childTurns++;
      yield childTurns === 1
        ? { content: '', toolCalls: [{ id: 'child-null', name: 'read_file', argumentsRaw: 'null' }], done: true }
        : { content: 'RECOVERY: supplied fixture cannot be read without a path. done', done: true };
      return;
    }
    parentTurns++;
    yield parentTurns === 1
      ? { content: '', toolCalls: [{ id: 'parent-task', name: 'task', arguments: { kind: 'explore', prompt: 'CHILD_NULL inspect fixture' } }], done: true }
      : { content: 'Done.', done: true };
  } };
  await runAgentTurn({ registry, transport, model: 'synthetic', cwd: process.cwd(), mode: 'agent',
    messages: [{ role: 'user', content: 'Inspect the supplied fixture.' }], maxTurns: 2,
    continueOnProse: false, yolo: true, onEvent: e => events.push(e) });
  assert.equal(childTurns, 2);
  const history = childRequests[1].messages;
  const rejected = history.find((m: any) => m.tool_calls?.some((c: any) => c.id === 'child-null'));
  assert.equal(JSON.parse(rejected.tool_calls[0].function.arguments), null);
  assert.match(history.find((m: any) => m.tool_call_id === 'child-null').content, /^ERROR:/);
  const result = events.find(e => e.type === 'toolResult' && e.id === 'parent-task');
  assert.equal(result?.ok, true);
  assert.match(result.content, /RECOVERY: supplied fixture/);
  assert.match(result.content, /LAST_ERROR: ERROR:/);
  assert.doesNotMatch(result.content, /TypeError/);
});
