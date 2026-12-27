import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { compactThread, estimateMessageTokens } from '../src/compactMessages';
import { applyTodoWrite } from '../src/todos';
import type { AgentMessage } from '../src/types';

it('retains the entire parallel tool round when the recent tail starts inside its results', () => {
  const messages: AgentMessage[] = [
    { role: 'system', content: 'system' },
    { role: 'user', content: 'Fix the supplied task' },
    { role: 'assistant', content: 'old context '.repeat(2000) },
    { role: 'assistant', content: '', toolCalls: [
      { id: 'read-task', name: 'read_file', arguments: { path: 'TASK.md' } },
      { id: 'read-source', name: 'read_file', arguments: { path: 'app.py' } },
    ] },
    { role: 'tool', name: 'read_file', toolCallId: 'read-task', content: 'TASK_SENTINEL' },
    { role: 'tool', name: 'read_file', toolCallId: 'read-source', content: 'SOURCE_SENTINEL' },
    { role: 'assistant', content: 'Ready to edit.' },
  ];
  const before = structuredClone(messages);
  for (const keepRecent of [2, 3, 4]) {
    const packed = compactThread(messages, { maxTokens: 200, keepRecent });
    assert.equal(packed.compacted, true);
    assert.deepEqual(packed.messages.filter(message => message.role === 'tool').map(message => message.toolCallId),
      ['read-task', 'read-source']);
    assert.deepEqual(packed.messages.find(message => message.toolCalls)?.toolCalls, messages[3].toolCalls);
    assert.deepEqual(messages, before);
    const resumed = JSON.parse(JSON.stringify(packed.messages)) as AgentMessage[];
    resumed.push({ role: 'assistant', content: 'new context '.repeat(1000) });
    const again = compactThread(resumed, { maxTokens: 200, keepRecent: 3 });
    assert.deepEqual(again.messages.filter(message => message.role === 'tool').map(message => message.toolCallId),
      ['read-task', 'read-source']);
  }
});

it('summarizes an old tool round as a whole without borrowing a result from a later round', () => {
  const messages: AgentMessage[] = [
    { role: 'user', content: 'Task' },
    { role: 'assistant', content: '', toolCalls: [{ id: 'old', name: 'read_file', arguments: { path: 'old.txt' } }] },
    { role: 'tool', name: 'read_file', toolCallId: 'old', content: 'old '.repeat(4000) },
    { role: 'assistant', content: '', toolCalls: [{ id: 'new', name: 'read_file', arguments: { path: 'new.txt' } }] },
    { role: 'tool', name: 'read_file', toolCallId: 'new', content: 'new result' },
  ];
  const packed = compactThread(messages, { maxTokens: 100, keepRecent: 1 });
  assert.deepEqual(packed.messages.filter(message => message.toolCalls).flatMap(message => message.toolCalls!.map(call => call.id)), ['new']);
  assert.deepEqual(packed.messages.filter(message => message.role === 'tool').map(message => message.toolCallId), ['new']);
});

describe('compactThread', () => {
  it('keeps the task and the latest user instruction', () => {
    const blob = 'x'.repeat(20_000);
    const messages: AgentMessage[] = [
      { role: 'system', content: 'system prompt' },
      { role: 'user', content: 'Fix the login bug' },
      { role: 'assistant', content: 'reading' },
      { role: 'tool', name: 'read_file', toolCallId: 'c1', content: blob },
      { role: 'user', content: 'Also rename the helper' },
    ];
    assert.ok(estimateMessageTokens(messages) > 100);
    const packed = compactThread(messages, { maxTokens: 100, keepRecent: 1 });
    assert.equal(packed.compacted, true);
    const text = packed.messages.map((m) => m.content).join('\n');
    assert.match(text, /Fix the login bug/);
    assert.match(text, /Also rename the helper/);
    assert.match(text, /system prompt/);
    assert.ok(!text.includes(blob));
    assert.match(text, /Earlier turns compacted/);
  });

  it('leaves a short thread unchanged', () => {
    const messages: AgentMessage[] = [
      { role: 'system', content: 'sys' },
      { role: 'user', content: 'hi' },
    ];
    const packed = compactThread(messages, { maxTokens: 24_000 });
    assert.equal(packed.compacted, false);
    assert.equal(packed.messages, messages);
  });

  it('records todos in the summary', () => {
    const messages: AgentMessage[] = [
      { role: 'user', content: 'task' },
      { role: 'tool', name: 'grep', toolCallId: 'g', content: 'y'.repeat(8000) },
      { role: 'user', content: 'latest' },
    ];
    const packed = compactThread(messages, {
      maxTokens: 50,
      keepRecent: 1,
      todos: [{ id: '1', content: 'Run tests', status: 'in_progress' }],
    });
    const summary = packed.messages.find((m) =>
      (m.content || '').includes('Earlier turns'),
    );
    assert.match(summary?.content || '', /\[in_progress\] Run tests/);
    assert.match(packed.messages.map((m) => m.content).join('\n'), /latest/);
  });
});

describe('applyTodoWrite', () => {
  it('merges by id and refuses a missing list', () => {
    const todos = [{ id: '1', content: 'Read', status: 'pending' as const }];
    const merged = applyTodoWrite(todos, {
      merge: true,
      todos: [{ id: '1', content: 'Read', status: 'completed' }, { id: '2', content: 'Test', status: 'nope' }],
    });
    assert.equal(merged.ok, true);
    if (!merged.ok) return;
    assert.equal(merged.todos[0]?.status, 'completed');
    assert.equal(merged.todos[1]?.status, 'pending');
    const missing = applyTodoWrite(undefined, { todos: [] });
    assert.equal(missing.ok, false);
  });
});


it('compacts an old oversized tool call while preserving task, instructions and todos', () => {
  const messages: AgentMessage[] = [
    { role: 'system', content: 'Keep authority unchanged.' },
    { role: 'user', content: 'Original task.' },
    { role: 'assistant', content: '', toolCalls: [{ id: 'large', name: 'write_file',
      arguments: { path: 'example.txt', content: 'x'.repeat(200000) } }] },
    { role: 'tool', content: 'written', toolCallId: 'large' },
    { role: 'user', content: 'Now independently verify.' },
  ];
  assert.ok(estimateMessageTokens(messages) > 50000);
  const packed = compactThread(messages, { maxTokens: 24000, keepRecent: 1,
    todos: [{ id: 'review', content: 'Independent review pending', status: 'pending' }] });
  assert.equal(packed.compacted, true);
  assert.ok(estimateMessageTokens(packed.messages) < 24000);
  const text = JSON.stringify(packed.messages);
  for (const required of ['Keep authority unchanged.', 'Original task.', 'Now independently verify.',
    'Independent review pending']) assert.ok(text.includes(required));
});


it('retains the real task through serialized repeated compactions and preserves the latest tool pair', () => {
  // User text that resembles the summary is still an ordinary task.
  const task = { role: 'user' as const, content: '[Earlier turns compacted. Task and latest instruction are kept.]\nFix the original bug; preserve backward compatibility.' };
  let messages: AgentMessage[] = [
    { role: 'system', content: 'Keep system authority unchanged.' }, task,
    { role: 'assistant', content: 'old output '.repeat(4000) },
    { role: 'user', content: 'Keep the original API stable.' },
  ];
  for (let round = 0; round < 3; round++) {
    const latest = { role: 'user' as const, content: `Latest instruction ${round}: verify the tests before finishing.` };
    const call: AgentMessage = { role: 'assistant', content: '', toolCalls: [
      { id: `test-${round}`, name: 'shell', arguments: { command: 'npm test' } },
    ] };
    const result: AgentMessage = { role: 'tool', name: 'shell', toolCallId: `test-${round}`, content: 'Tests passed.' };
    messages.push({ role: 'assistant', content: 'discardable '.repeat(4000) }, latest, call, result);
    const packed = compactThread(messages, { maxTokens: 2000, keepRecent: 1 });
    assert.equal(packed.compacted, true);
    assert.deepEqual(packed.messages.find(message => message.role === 'user'), task);
    assert.equal(packed.messages.filter(message => message.content === task.content).length, 1);
    assert.deepEqual(packed.messages.filter(message => message.role === 'user').at(-1), latest);
    const callIndex = packed.messages.findIndex(message => message.toolCalls?.[0]?.id === `test-${round}`);
    assert.ok(callIndex >= 0);
    assert.deepEqual(packed.messages[callIndex + 1], result);
    assert.equal(packed.messages[0]?.role, 'system');
    messages = JSON.parse(JSON.stringify(packed.messages));
  }
});

it('does not turn a generated summary into the first user task in a userless thread', () => {
  const packed = compactThread([
    { role: 'system', content: 'System instructions.' },
    { role: 'assistant', content: 'old context '.repeat(1000) },
    { role: 'assistant', content: 'Ready.' },
  ], { maxTokens: 100, keepRecent: 1 });
  assert.equal(packed.messages.some(message => message.role === 'user'), false);
  const task: AgentMessage = { role: 'user', content: 'The first actual task.' };
  packed.messages.push(task, { role: 'assistant', content: 'large output '.repeat(1000) },
    { role: 'user', content: 'Latest instruction.' });
  const next = compactThread(packed.messages, { maxTokens: 100, keepRecent: 1 });
  assert.deepEqual(next.messages.find(message => message.role === 'user'), task);
});
