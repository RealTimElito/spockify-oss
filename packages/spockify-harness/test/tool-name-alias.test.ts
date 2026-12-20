import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { ModelTransport } from '@spockify/ide-client';
import { ToolRegistry, runHarness } from '../src/index';
import { normalizeOfferedToolAlias } from '../src/loop';
import type { HarnessSession } from '../src/types';

const offered = [{ function: { name: 'read' } }];

describe('qualified model tool names', () => {
  it('normalizes only an exact alias of a tool offered on this turn', () => {
    assert.equal(normalizeOfferedToolAlias('assistant.functions.read', offered), 'read');
    assert.equal(normalizeOfferedToolAlias('assistant.functions.glob',
      [{ function: { name: 'glob' } }]), 'glob');
    assert.equal(normalizeOfferedToolAlias('read', offered), 'read');
    assert.equal(normalizeOfferedToolAlias('assistant.functions.write_file', offered),
      'assistant.functions.write_file');
    assert.equal(normalizeOfferedToolAlias('assistant.functions.read.extra', offered),
      'assistant.functions.read.extra');
    assert.equal(normalizeOfferedToolAlias('other.functions.read', offered),
      'other.functions.read');
  });

  for (const toolName of ['read', 'glob']) for (const useFence of [false, true]) {
    it(`executes an offered ${toolName} alias from ${useFence ? 'a tool fence' : 'native tool_calls'}`, async () => {
      let turns = 0;
      let executions = 0;
      const transport = {
        async *streamChatCompletions() {
          turns += 1;
          if (turns === 1) {
            if (useFence) {
              yield {
                content: `\`\`\`tool\n{"name":"assistant.functions.${toolName}","arguments":{"path":"TASK.md"}}\n\`\`\``,
                done: true,
              };
            } else {
              yield {
                content: '',
                done: true,
                toolCalls: [{ id: `alias-${toolName}`, name: `assistant.functions.${toolName}`,
                  arguments: { path: 'TASK.md' } }],
              };
            }
            return;
          }
          yield { content: 'Done.', done: true };
        },
      } as unknown as ModelTransport;
      const registry = new ToolRegistry();
      registry.register({
        name: toolName, description: 'Read an allowed file', mutates: false,
        parameters: { type: 'object', properties: { path: { type: 'string' } } },
      }, async (args) => {
        assert.deepEqual(args, { path: 'TASK.md' });
        executions += 1;
        return { ok: true, content: 'task contents' };
      });
      const session: HarnessSession = {
        messages: [{ role: 'user', content: 'Read TASK.md.' }],
        tick: 0, readSet: [], toolLog: [], todos: [], cwd: process.cwd(),
        model: 'gpt-oss-20b',
      };
      for await (const _event of runHarness({
        transport, session, registry,
        policy: { mode: 'agent', yolo: true, maxTurns: 2,
          codingSpawn: false, repoRepairNudges: false },
        continueOnProse: false,
      })) { /* drain */ }
      assert.equal(executions, 1);
      assert.equal(turns, 2);
    });
  }

  it('does not execute a registered mutation when either name was not offered', async () => {
    let turns = 0;
    let writes = 0;
    let secondMessages: Array<{ role: string; tool_calls?: Array<{ id: string }>;
      tool_call_id?: string }> = [];
    const transport = {
      async *streamChatCompletions(req: { messages: typeof secondMessages }) {
        turns += 1;
        if (turns === 1) {
          yield { content: '', done: true, toolCalls: [
            { id: 'hidden-alias', name: 'assistant.functions.write_file',
              arguments: { path: 'x' } },
            { id: 'hidden-canonical', name: 'write_file',
              arguments: { path: 'x' } },
          ] };
          return;
        }
        secondMessages = req.messages;
        yield { content: 'Done.', done: true };
      },
    } as unknown as ModelTransport;
    const registry = new ToolRegistry();
    registry.register({ name: 'read', description: 'Read', mutates: false,
      parameters: { type: 'object' } }, async () => ({ ok: true, content: 'read' }));
    registry.register({ name: 'write_file', description: 'Write', mutates: true,
      parameters: { type: 'object' } }, async () => {
      writes += 1;
      return { ok: true, content: 'written' };
    });
    const session: HarnessSession = {
      messages: [{ role: 'user', content: 'Read the task and write a change.' }],
      tick: 0, readSet: [], toolLog: [], todos: [], cwd: process.cwd(),
      model: 'gpt-oss-20b',
    };
    const errors: string[] = [];
    for await (const event of runHarness({
      transport, session, registry,
      policy: { mode: 'agent', yolo: true, maxTurns: 2,
        codingSpawn: false, repoRepairNudges: false },
      visibleTools: () => ['read'],
      continueOnProse: false,
    })) {
      if (event.type === 'toolResult' && event.error) errors.push(event.error);
    }
    assert.equal(writes, 0);
    assert.deepEqual(errors, [
      'Tool not offered on this turn: assistant.functions.write_file',
      'Tool not offered on this turn: write_file',
    ]);
    const calls = secondMessages.flatMap((message) => message.tool_calls || []);
    const results = secondMessages.filter((message) => message.role === 'tool');
    assert.deepEqual(calls.map((call) => call.id), ['hidden-alias', 'hidden-canonical']);
    assert.deepEqual(results.map((result) => result.tool_call_id),
      ['hidden-alias', 'hidden-canonical']);
  });

  it('reserves an unoffered call ID so a later offered call cannot replay it', async () => {
    let turns = 0;
    let reads = 0;
    const transport = {
      async *streamChatCompletions() {
        turns += 1;
        if (turns === 1) {
          yield { content: '', done: true, toolCalls: [
            { id: 'reused', name: 'write_file', arguments: { path: 'x' } },
            { id: 'reused', name: 'read', arguments: { path: 'TASK.md' } },
          ] };
          return;
        }
        yield { content: 'Done.', done: true };
      },
    } as unknown as ModelTransport;
    const registry = new ToolRegistry();
    registry.register({ name: 'read', description: 'Read', mutates: false,
      parameters: { type: 'object' } }, async () => {
      reads += 1;
      return { ok: true, content: 'read' };
    });
    registry.register({ name: 'write_file', description: 'Write', mutates: true,
      parameters: { type: 'object' } }, async () => ({ ok: true, content: 'written' }));
    const session: HarnessSession = {
      messages: [{ role: 'user', content: 'Read the task.' }],
      tick: 0, readSet: [], toolLog: [], todos: [], cwd: process.cwd(),
      model: 'gpt-oss-20b',
    };
    const errors: string[] = [];
    for await (const event of runHarness({
      transport, session, registry,
      policy: { mode: 'agent', yolo: true, maxTurns: 2,
        codingSpawn: false, repoRepairNudges: false },
      visibleTools: () => ['read'],
      continueOnProse: false,
    })) {
      if (event.type === 'toolResult' && event.error) errors.push(event.error);
    }
    assert.equal(reads, 0);
    assert.deepEqual(errors, [
      'Tool not offered on this turn: write_file',
      'replay_protection: reused tool_call_id reused',
    ]);
  });
});
