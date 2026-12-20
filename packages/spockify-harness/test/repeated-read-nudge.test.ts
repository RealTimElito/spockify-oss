import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import type { ModelTransport } from '@spockify/ide-client';
import { registerHarnessTools, runAgentTurn, ToolRegistry } from '../src/index';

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
  it('replays the observed interleaved read/glob failure without mistaking guidance for a successful edit', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'spockify-read-replay-'));
    const task = '# Python implementation\nImplement parse_percent(text) in src/percent.py.\n';
    const stub = 'def parse_percent(text):\n    raise NotImplementedError\n';
    await mkdir(join(cwd, 'src'));
    await writeFile(join(cwd, 'TASK.md'), task);
    await writeFile(join(cwd, 'src/percent.py'), stub);
    const sequence = [
      ['read', { path: 'TASK.md' }],
      ['read_file', { path: 'TASK.md', limit: 20 }],
      ['glob', { pattern: '**/*.py' }],
      ['read', { path: 'TASK.md', end: 100 }],
      ['read_file', { path: 'TASK.md' }],
      ['read', { path: 'TASK.md', start: 1 }],
      ['glob', { pattern: 'percent' }],
      ['glob', { pattern: '*' }],
      ['read', { path: 'TASK.md', limit: 100 }],
      ['read', { path: 'TASK.md' }],
      ['read', { path: 'src/percent.py' }],
      ['read', { path: 'src/percent.py' }],
    ] as const;
    const requests: Array<{ messages: Array<{ role: string; content?: string }>; tools?: Array<{ function: { name: string } }> }> = [];
    const statuses: string[] = [];
    const transport = {
      async *streamChatCompletions(request: typeof requests[number]) {
        requests.push(request);
        const [name, args] = sequence[requests.length - 1]!;
        yield { content: '', done: true, toolCalls: [{
          id: `tool-${requests.length}`, name, arguments: args,
        }] };
      },
    } as unknown as ModelTransport;
    const registry = new ToolRegistry();
    registerHarnessTools(registry);
    try {
      const transcript = await runAgentTurn({
        transport, registry, model: 'gpt-oss-20b', mode: 'agent',
        messages: [{ role: 'user', content: 'Read TASK.md and implement src/percent.py.' }],
        cwd, yolo: true, maxTurns: sequence.length,
        allowCodingSpawn: false, continueOnProse: false,
        onEvent: (event) => { if (event.type === 'status') statuses.push(event.text); },
      });
      assert.equal(requests.length, 12);
      assert.equal(statuses.filter((s) => s === 'nudge: advance after repeated read').length, 1);
      assert.equal(statuses.filter((s) => s === 'guidance: repeated-read included in model request').length, 1);
      assert.equal(requests.slice(0, 6).every((r) => !r.messages.some((m) => repeatedReadNudge.test(m.content || ''))), true);
      assert.equal(requests.slice(6).every((r) => r.messages.some((m) => repeatedReadNudge.test(m.content || ''))), true);
      assert.equal(requests.every((r) => ['apply_patch', 'edit_file', 'write_file'].every((name) =>
        r.tools?.some((tool) => tool.function.name === name))), true);
      assert.equal(transcript.some((m) => repeatedReadNudge.test(m.content)), false);
      assert.equal(await readFile(join(cwd, 'src/percent.py'), 'utf8'), stub);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('gives the model one bounded nudge after five identical successful reads', async () => {
    const { requests, warnings, result } = await exerciseReadLoop();
    assert.deepEqual(warnings, [5]);
    assert.equal(requests.length, 6);
    assert.equal(requests.slice(0, 5).flatMap((r) => r.messages)
      .filter((m) => repeatedReadNudge.test(m.content || '')).length, 0);
    assert.equal(requests[5]!.messages.filter((m) => repeatedReadNudge.test(m.content || '')).length, 1);
    assert.equal(result.filter((m) => repeatedReadNudge.test(m.content)).length, 0);
  });

  it('does not claim guidance reached a model when the read loop exhausts the final turn', async () => {
    const statuses: string[] = [];
    let turn = 0;
    const transport = {
      async *streamChatCompletions() {
        turn += 1;
        yield { content: '', done: true, toolCalls: [{
          id: `read-${turn}`, name: 'read', arguments: { path: 'TASK.md' },
        }] };
      },
    } as unknown as ModelTransport;
    const registry = new ToolRegistry();
    registry.register({ name: 'read', description: 'Read file', mutates: false,
      parameters: { type: 'object' } }, async () => ({ ok: true, content: 'unchanged task' }));
    await runAgentTurn({
      transport, registry, model: 'gpt-oss-20b', mode: 'agent',
      messages: [{ role: 'user', content: 'Read TASK.md, then implement the function.' }],
      cwd: process.cwd(), yolo: true, maxTurns: 5, allowCodingSpawn: false,
      continueOnProse: false, onEvent: (event) => {
        if (event.type === 'status') statuses.push(event.text);
      },
    });
    assert.equal(statuses.filter((s) => s === 'nudge: advance after repeated read').length, 1);
    assert.equal(statuses.filter((s) => s === 'guidance: repeated-read included in model request').length, 0);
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
