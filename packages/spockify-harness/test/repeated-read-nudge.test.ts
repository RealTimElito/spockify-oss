import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { ModelTransport } from '@spockify/ide-client';
import { runAgentTurn, ToolRegistry } from '../src/index';

const repeatedReadNudge = /read the same unchanged file repeatedly/i;

async function exerciseReadLoop(opts: {
  changingResults?: boolean;
  changingSuffix?: boolean;
  mode?: 'agent' | 'plan';
  readsBeforeDone?: number;
  userMessage?: string;
} = {}) {
  let turn = 0;
  let reads = 0;
  const requests: Array<{ messages: Array<{ role: string; content?: string }> }> = [];
  const warnings: number[] = [];
  const transport = {
    async *streamChatCompletions(request: { messages: Array<{ role: string; content?: string }> }) {
      requests.push(request);
      turn += 1;
      if (turn <= (opts.readsBeforeDone ?? 5)) {
        yield { content: '', done: true, toolCalls: [{
          id: `read-${turn}`, name: 'read', arguments: { path: 'TASK.md' },
        }] };
        return;
      }
      yield { content: 'Done.', done: true };
    },
  } as unknown as ModelTransport;
  const registry = new ToolRegistry();
  registry.register({
    name: 'read', description: 'Read an allowed file', mutates: false,
    parameters: { type: 'object', properties: { path: { type: 'string' } } },
  }, async () => ({ ok: true, content: opts.changingSuffix
    ? 'x'.repeat(4_100) + `version ${++reads}`
    : opts.changingResults ? `version ${++reads}` : 'unchanged task' }));
  const result = await runAgentTurn({
    transport, registry, model: 'gpt-oss-20b', mode: opts.mode ?? 'agent',
    messages: [{ role: 'user', content: opts.userMessage ?? 'Read TASK.md, then implement the function.' }],
    cwd: process.cwd(), yolo: true, maxTurns: (opts.readsBeforeDone ?? 5) + 1,
    allowCodingSpawn: false,
    continueOnProse: false, skipRepoRepairNudge: true,
    onEvent: (event) => { if (event.type === 'loopWarning') warnings.push(event.count); },
  });
  return { requests, warnings, result };
}

describe('repeated unchanged read guidance', () => {
  it('gives the model one bounded nudge after five identical successful reads', async () => {
    const { requests, warnings, result } = await exerciseReadLoop();
    assert.deepEqual(warnings, [5]);
    assert.equal(requests.length, 6);
    assert.equal(requests.slice(0, 5).flatMap((r) => r.messages)
      .filter((m) => repeatedReadNudge.test(m.content || '')).length, 0);
    assert.equal(requests[5]!.messages.filter((m) => repeatedReadNudge.test(m.content || '')).length, 1);
    assert.equal(result.filter((m) => repeatedReadNudge.test(m.content)).length, 0);
  });

  it('does not interrupt valid rereads whose results change', async () => {
    const { requests, warnings } = await exerciseReadLoop({ changingResults: true });
    assert.deepEqual(warnings, []);
    assert.equal(requests[5]!.messages.filter((m) => repeatedReadNudge.test(m.content || '')).length, 0);
  });

  it('recognizes the same full file content across redundant range arguments and read aliases', async () => {
    let turn = 0;
    const requests: Array<{ messages: Array<{ role: string; content?: string }> }> = [];
    const transport = {
      async *streamChatCompletions(request: { messages: Array<{ role: string; content?: string }> }) {
        requests.push(request);
        turn += 1;
        if (turn <= 5) {
          yield { content: '', done: true, toolCalls: [{
            id: `read-${turn}`, name: turn % 2 ? 'read' : 'read_file',
            arguments: { path: 'TASK.md', limit: 100 + turn },
          }] };
          return;
        }
        yield { content: 'Done.', done: true };
      },
    } as unknown as ModelTransport;
    const registry = new ToolRegistry();
    for (const name of ['read', 'read_file']) {
      registry.register({ name, description: 'Read an allowed file', mutates: false,
        parameters: { type: 'object' } }, async () => ({ ok: true, content: 'unchanged task' }));
    }
    await runAgentTurn({
      transport, registry, model: 'gpt-oss-20b', mode: 'agent',
      messages: [{ role: 'user', content: 'Read TASK.md, then implement the function.' }],
      cwd: process.cwd(), yolo: true, maxTurns: 6, allowCodingSpawn: false,
      continueOnProse: false, skipRepoRepairNudge: true,
    });
    assert.equal(requests.length, 6);
    assert.equal(requests[5]!.messages.filter((m) => repeatedReadNudge.test(m.content || '')).length, 1);
  });

  it('does not treat a changed suffix beyond LoopDetector’s prefix as unchanged', async () => {
    const { requests, warnings } = await exerciseReadLoop({ changingSuffix: true });
    assert.deepEqual(warnings, [5]);
    assert.equal(requests[5]!.messages.filter((m) => repeatedReadNudge.test(m.content || '')).length, 0);
  });

  it('sends the control nudge only once even if identical reads continue', async () => {
    const { requests, warnings, result } = await exerciseReadLoop({ readsBeforeDone: 7 });
    assert.deepEqual(warnings, [5, 6, 7]);
    assert.deepEqual(requests.map((r) => r.messages.filter((m) =>
      repeatedReadNudge.test(m.content || '')).length), [0, 0, 0, 0, 0, 1, 1, 1]);
    assert.equal(result.filter((m) => repeatedReadNudge.test(m.content)).length, 0);
  });

  it('preserves a real user message identical to the control text', async () => {
    const first = await exerciseReadLoop();
    const controlText = first.requests[5]!.messages.find((m) =>
      repeatedReadNudge.test(m.content || ''))!.content!;
    const { result } = await exerciseReadLoop({ userMessage: controlText });
    assert.equal(result.filter((m) => m.role === 'user' && m.content === controlText).length, 1);
  });

  it('does not send a read nudge after a successful write', async () => {
    let turn = 0;
    let writes = 0;
    const requests: Array<{ messages: Array<{ role: string; content?: string }> }> = [];
    const transport = {
      async *streamChatCompletions(request: { messages: Array<{ role: string; content?: string }> }) {
        requests.push(request);
        turn += 1;
        if (turn <= 6) {
          const write = turn === 5;
          yield { content: '', done: true, toolCalls: [{
            id: `tool-${turn}`, name: write ? 'apply_patch' : 'read',
            arguments: write ? { patch: 'safe' } : { path: 'TASK.md' },
          }] };
          return;
        }
        yield { content: 'Done.', done: true };
      },
    } as unknown as ModelTransport;
    const registry = new ToolRegistry();
    registry.register({ name: 'read', description: 'Read an allowed file', mutates: false,
      parameters: { type: 'object' } }, async () => ({ ok: true, content: 'unchanged task' }));
    registry.register({ name: 'apply_patch', description: 'Apply an allowed patch', mutates: true,
      parameters: { type: 'object' } }, async () => {
      writes += 1;
      return { ok: true, content: 'patched' };
    });
    await runAgentTurn({
      transport, registry, model: 'gpt-oss-20b', mode: 'agent',
      messages: [{ role: 'user', content: 'Read TASK.md and implement the function.' }],
      cwd: process.cwd(), yolo: true, maxTurns: 7, allowCodingSpawn: false,
      continueOnProse: false, skipRepoRepairNudge: true,
    });
    assert.equal(writes, 1);
    assert.equal(requests.length, 7);
    assert.equal(requests[6]!.messages.filter((m) => repeatedReadNudge.test(m.content || '')).length, 0);
  });

  it('does not steer a read-only analysis turn toward editing', async () => {
    const { requests, warnings } = await exerciseReadLoop({ mode: 'plan' });
    assert.deepEqual(warnings, [5]);
    assert.equal(requests[5]!.messages.filter((m) => repeatedReadNudge.test(m.content || '')).length, 0);
  });

  it('does not mistake parallel duplicate reads for five model turns', async () => {
    let turn = 0;
    const requests: Array<{ messages: Array<{ role: string; content?: string }> }> = [];
    const transport = {
      async *streamChatCompletions(request: { messages: Array<{ role: string; content?: string }> }) {
        requests.push(request);
        turn += 1;
        yield turn === 1
          ? { content: '', done: true, toolCalls: Array.from({ length: 5 }, (_, i) => ({
              id: `parallel-${i}`, name: 'read', arguments: { path: 'TASK.md' },
            })) }
          : { content: 'Done.', done: true };
      },
    } as unknown as ModelTransport;
    const registry = new ToolRegistry();
    registry.register({ name: 'read', description: 'Read an allowed file', mutates: false,
      parameters: { type: 'object' } }, async () => ({ ok: true, content: 'unchanged task' }));
    await runAgentTurn({
      transport, registry, model: 'gpt-oss-20b', mode: 'agent',
      messages: [{ role: 'user', content: 'Read TASK.md, then implement the function.' }],
      cwd: process.cwd(), yolo: true, maxTurns: 2, allowCodingSpawn: false,
      continueOnProse: false, skipRepoRepairNudge: true,
    });
    assert.equal(requests[1]!.messages.filter((m) => repeatedReadNudge.test(m.content || '')).length, 0);
  });
});
